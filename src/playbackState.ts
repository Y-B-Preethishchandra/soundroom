import { replayGainToLinear } from './musicUtils';
import type { Track } from './musicTypes';

export const PLAYBACK_SESSION_VERSION = 1;

export type PlaybackSessionSnapshot = {
  version: number;
  queueTrackIds: string[];
  currentTrackId: string | null;
  shuffle: boolean;
  repeat: boolean;
  repeatAll: boolean;
  position: number;
};

export type PlaybackStatusSnapshot = {
  currentTime: number;
  duration: number;
  playing: boolean;
};

/**
 * Scales user volume [0, 1] by track ReplayGain when enabled and clamps to Web/native [0, 1].
 */
export function computeEffectiveTrackVolume(
  baseVolume: number,
  track: Pick<Track, 'replayGainDb'> | null | undefined,
  replayGainEnabled: boolean,
): number {
  const clampedBase = Number.isFinite(baseVolume) ? Math.max(0, Math.min(1, baseVolume)) : 1;
  if (!replayGainEnabled || !track) return clampedBase;
  const gain = replayGainToLinear(track.replayGainDb);
  return Math.max(0, Math.min(1, clampedBase * gain));
}

/**
 * Computes the next playable queue index for manual skips or EOF wrap-around.
 * Repeat-All wraps only across currently available queue entries.
 */
export function nextAvailableQueueIndex(
  queue: readonly Pick<Track, 'id' | 'unavailable'>[],
  currentTrackId: string | null | undefined,
  direction: 1 | -1,
  isRepeatAll: boolean,
): number {
  if (queue.length === 0) return -1;
  const currentIndex = currentTrackId
    ? queue.findIndex((track) => track.id === currentTrackId)
    : -1;
  if (currentIndex < 0) {
    if (direction < 0) return -1;
    return queue.findIndex((track) => track.unavailable !== true);
  }

  for (let step = 1; step <= queue.length; step += 1) {
    const rawIndex = currentIndex + direction * step;
    if (rawIndex < 0 || rawIndex >= queue.length) {
      if (!isRepeatAll) return -1;
      const wrappedIndex = ((rawIndex % queue.length) + queue.length) % queue.length;
      if (wrappedIndex === currentIndex && queue[currentIndex]?.unavailable === true) {
        return -1;
      }
      if (queue[wrappedIndex]?.unavailable !== true) return wrappedIndex;
      continue;
    }
    if (queue[rawIndex]?.unavailable !== true) return rawIndex;
  }

  return -1;
}

/**
 * Bounds a restored playback position against a known positive track duration.
 */
export function clampRestoredPosition(position: number, duration?: number): number {
  if (!Number.isFinite(position) || position < 0) return 0;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    return position;
  }
  return Math.min(position, duration);
}

/**
 * Validates and resolves a persisted playback session against currently available tracks.
 */
export function resolveSessionRestore(
  rawSession: unknown,
  tracks: readonly Track[],
  expectedVersion = PLAYBACK_SESSION_VERSION,
): {
  queue: Track[];
  currentTrack: Track | null;
  position: number;
  shuffle: boolean;
  repeat: boolean;
  repeatAll: boolean;
} | null {
  if (typeof rawSession !== 'object' || rawSession === null) return null;
  const session = rawSession as Record<string, unknown>;
  if (!Array.isArray(session.queueTrackIds)) return null;
  if (
    session.version !== undefined &&
    (typeof session.version !== 'number' || session.version !== expectedVersion)
  ) {
    return null;
  }

  const byId = new Map(tracks.map((track) => [track.id, track]));
  const seenQueueIds = new Set<string>();
  const queue: Track[] = [];
  for (const id of session.queueTrackIds) {
    if (typeof id !== 'string' || seenQueueIds.has(id)) continue;
    seenQueueIds.add(id);
    const track = byId.get(id);
    if (track && track.unavailable !== true) {
      queue.push(track);
    }
  }

  let currentTrack: Track | null = null;
  let position = 0;
  if (typeof session.currentTrackId === 'string') {
    const savedTrack = queue.find((track) => track.id === session.currentTrackId);
    if (savedTrack) {
      currentTrack = savedTrack;
      position =
        typeof session.position === 'number' && Number.isFinite(session.position)
          ? clampRestoredPosition(session.position, savedTrack.duration)
          : 0;
    }
  }

  return {
    queue,
    currentTrack,
    position,
    shuffle: typeof session.shuffle === 'boolean' ? session.shuffle : false,
    repeat: typeof session.repeat === 'boolean' ? session.repeat : false,
    repeatAll: typeof session.repeatAll === 'boolean' ? session.repeatAll : false,
  };
}

/**
 * Pre-load zero status events arriving before `onAudioLoad` finishes seeking should not
 * overwrite a restored track position; duration metadata > 0 may still be adopted.
 */
export function shouldDeferZeroStatusDuringRestore(
  pendingRestoredPosition: number | null,
  status: PlaybackStatusSnapshot,
): boolean {
  return (
    pendingRestoredPosition !== null &&
    status.currentTime === 0 &&
    !status.playing
  );
}

/**
 * Computes normalized crossfade gains capped by each track's effective target volume.
 */
export function computeCrossfadeStepVolumes(
  elapsedMs: number,
  durationMs: number,
  outgoingMaxVolume: number,
  incomingMaxVolume: number,
): { ratio: number; outgoingVolume: number; incomingVolume: number; complete: boolean } {
  const safeDuration = Math.max(1, durationMs);
  const ratio = Math.max(0, Math.min(1, elapsedMs / safeDuration));
  return {
    ratio,
    outgoingVolume: outgoingMaxVolume * (1 - ratio),
    incomingVolume: incomingMaxVolume * ratio,
    complete: ratio >= 1,
  };
}

/**
 * Removes a permanently failed track from the active queue and picks the next
 * playable track forward in queue order (wrapping when Repeat-All is enabled).
 */
export function resolveErrorFallbackQueue<T extends Pick<Track, 'id' | 'unavailable'>>(
  queue: readonly T[],
  failedTrackId: string,
  isRepeating: boolean,
  isRepeatAll: boolean,
): { remainingQueue: T[]; nextTrack: T | undefined } {
  const markedQueue = queue.map((track) =>
    track.id === failedTrackId ? { ...track, unavailable: true as const } : track,
  );
  const nextIdx = isRepeating
    ? -1
    : nextAvailableQueueIndex(markedQueue, failedTrackId, 1, isRepeatAll);
  const nextRawTrack = nextIdx >= 0 ? markedQueue[nextIdx] : undefined;
  const remainingQueue = queue.filter(
    (track) => track.id !== failedTrackId && track.unavailable !== true,
  );
  const nextTrack = nextRawTrack
    ? remainingQueue.find((track) => track.id === nextRawTrack.id)
    : undefined;
  return { remainingQueue, nextTrack };
}

export type PlaybackNotificationPayloadInput = {
  title: string;
  artist: string;
  album?: string;
  artworkUri?: string;
  duration: number;
  elapsedTime: number;
  speed: number;
  state: 'playing' | 'paused';
  skipInterval?: number;
};

/**
 * Determines whether notification previous/next controls can advance in the queue.
 */
export function resolveNotificationNavigationFlags(
  queue: readonly Pick<Track, 'id' | 'unavailable'>[],
  currentTrackId: string | null | undefined,
  isRepeatAll: boolean,
): { hasNext: boolean; hasPrevious: boolean } {
  return {
    hasNext: nextAvailableQueueIndex(queue, currentTrackId, 1, isRepeatAll) >= 0,
    hasPrevious: nextAvailableQueueIndex(queue, currentTrackId, -1, isRepeatAll) >= 0,
  };
}

/**
 * Normalizes playback metadata, timing, speed, and artwork fields for native
 * lock-screen and notification transport controls.
 */
export function buildPlaybackNotificationPayload(
  input: PlaybackNotificationPayloadInput,
) {
  const duration =
    Number.isFinite(input.duration) && input.duration > 0 ? input.duration : 0;
  const rawElapsed =
    Number.isFinite(input.elapsedTime) && input.elapsedTime >= 0
      ? input.elapsedTime
      : 0;
  const elapsedTime = duration > 0 ? Math.min(rawElapsed, duration) : rawElapsed;
  const speed =
    Number.isFinite(input.speed) && input.speed > 0 ? input.speed : 1;
  return {
    title: input.title,
    artist: input.artist,
    album: input.album?.trim() ?? '',
    artwork: input.artworkUri?.trim() ?? '',
    duration,
    elapsedTime,
    speed,
    state: input.state,
    skipInterval: input.skipInterval ?? 15,
  };
}
