import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PLAYBACK_SESSION_VERSION,
  buildPlaybackNotificationPayload,
  clampRestoredPosition,
  computeCrossfadeStepVolumes,
  computeEffectiveTrackVolume,
  nextAvailableQueueIndex,
  resolveErrorFallbackQueue,
  resolveNotificationNavigationFlags,
  resolveSessionRestore,
  shouldDeferZeroStatusDuringRestore,
} from '../src/playbackState';
import type { Track } from '../src/musicTypes';

const makeTrack = (
  id: string,
  overrides: Partial<Track> = {},
): Track => ({
  id,
  fileName: `${id}.mp3`,
  title: `Track ${id}`,
  artist: 'Artist',
  uri: `file:///${id}.mp3`,
  addedAt: 1,
  ...overrides,
});

test('computes ReplayGain-scaled effective volume safely within [0, 1]', () => {
  assert.equal(computeEffectiveTrackVolume(0.8, { replayGainDb: -6.0206 }, false), 0.8);
  const attenuated = computeEffectiveTrackVolume(0.8, { replayGainDb: -6.0206 }, true);
  assert.ok(Math.abs(attenuated - 0.4) < 0.01);
  assert.equal(computeEffectiveTrackVolume(0.8, { replayGainDb: 12 }, true), 1);
  assert.equal(computeEffectiveTrackVolume(1.5, null, false), 1);
});

test('repeat-all and track navigation skip unavailable queue entries', () => {
  const queue = [
    makeTrack('t1', { unavailable: true }),
    makeTrack('t2'),
    makeTrack('t3', { unavailable: true }),
    makeTrack('t4'),
  ];

  assert.equal(nextAvailableQueueIndex(queue, 't2', 1, false), 3);
  assert.equal(nextAvailableQueueIndex(queue, 't4', 1, false), -1);
  assert.equal(nextAvailableQueueIndex(queue, 't4', 1, true), 1);
  assert.equal(nextAvailableQueueIndex(queue, 't2', -1, true), 3);
  assert.equal(
    nextAvailableQueueIndex([makeTrack('only', { unavailable: true })], 'only', 1, true),
    -1,
  );
});

test('session restore validates schema version, deduplicates IDs, and bounds position', () => {
  const tracks = [
    makeTrack('a', { duration: 180 }),
    makeTrack('b', { duration: 240, unavailable: true }),
    makeTrack('c', { duration: 300 }),
  ];

  assert.equal(
    resolveSessionRestore({ version: 999, queueTrackIds: ['a'] }, tracks, PLAYBACK_SESSION_VERSION),
    null,
  );

  const restored = resolveSessionRestore(
    {
      version: PLAYBACK_SESSION_VERSION,
      queueTrackIds: ['a', 'b', 'a', 'c'],
      currentTrackId: 'c',
      position: 500,
      shuffle: true,
      repeat: false,
      repeatAll: true,
    },
    tracks,
  );
  assert.ok(restored);
  assert.deepEqual(
    restored.queue.map((track) => track.id),
    ['a', 'c'],
  );
  assert.equal(restored.currentTrack?.id, 'c');
  assert.equal(restored.position, 300);
  assert.equal(restored.shuffle, true);
  assert.equal(restored.repeatAll, true);

  const orphanTrackRestore = resolveSessionRestore(
    {
      version: PLAYBACK_SESSION_VERSION,
      queueTrackIds: ['a'],
      currentTrackId: 'c',
      position: 20,
    },
    tracks,
  );
  assert.equal(orphanTrackRestore?.currentTrack, null);
  assert.equal(orphanTrackRestore?.position, 0);
  assert.equal(clampRestoredPosition(-10, 100), 0);
});

test('pre-load zero status guard protects pending restored position', () => {
  assert.equal(
    shouldDeferZeroStatusDuringRestore(42, { currentTime: 0, duration: 120, playing: false }),
    true,
  );
  assert.equal(
    shouldDeferZeroStatusDuringRestore(42, { currentTime: 42, duration: 120, playing: false }),
    false,
  );
  assert.equal(
    shouldDeferZeroStatusDuringRestore(null, { currentTime: 0, duration: 120, playing: false }),
    false,
  );
});

test('crossfade step volumes respect per-track max gains and completion boundary', () => {
  const start = computeCrossfadeStepVolumes(0, 3000, 0.8, 0.4);
  assert.equal(start.outgoingVolume, 0.8);
  assert.equal(start.incomingVolume, 0);
  assert.equal(start.complete, false);

  const mid = computeCrossfadeStepVolumes(1500, 3000, 0.8, 0.4);
  assert.ok(Math.abs(mid.outgoingVolume - 0.4) < 1e-6);
  assert.ok(Math.abs(mid.incomingVolume - 0.2) < 1e-6);
  assert.equal(mid.complete, false);

  const end = computeCrossfadeStepVolumes(3500, 3000, 0.8, 0.4);
  assert.equal(end.outgoingVolume, 0);
  assert.equal(end.incomingVolume, 0.4);
  assert.equal(end.complete, true);
});

test('error fallback advances forward under Repeat-All instead of jumping back to index 0', () => {
  const queue = [makeTrack('t1'), makeTrack('t2'), makeTrack('t3'), makeTrack('t4')];

  const midRepeatAll = resolveErrorFallbackQueue(queue, 't2', false, true);
  assert.deepEqual(midRepeatAll.remainingQueue.map((track) => track.id), ['t1', 't3', 't4']);
  assert.equal(midRepeatAll.nextTrack?.id, 't3');

  const lastRepeatAll = resolveErrorFallbackQueue(queue, 't4', false, true);
  assert.deepEqual(lastRepeatAll.remainingQueue.map((track) => track.id), ['t1', 't2', 't3']);
  assert.equal(lastRepeatAll.nextTrack?.id, 't1');

  const lastNoRepeat = resolveErrorFallbackQueue(queue, 't4', false, false);
  assert.deepEqual(lastNoRepeat.remainingQueue.map((track) => track.id), ['t1', 't2', 't3']);
  assert.equal(lastNoRepeat.nextTrack, undefined);

  const repeatOne = resolveErrorFallbackQueue(queue, 't2', true, true);
  assert.equal(repeatOne.nextTrack, undefined);
});

test('notification helpers compute queue bounds and normalized metadata payloads', () => {
  const queue = [makeTrack('t1'), makeTrack('t2', { unavailable: true }), makeTrack('t3')];

  assert.deepEqual(resolveNotificationNavigationFlags(queue, 't1', false), {
    hasNext: true,
    hasPrevious: false,
  });
  assert.deepEqual(resolveNotificationNavigationFlags(queue, 't3', false), {
    hasNext: false,
    hasPrevious: true,
  });
  assert.deepEqual(resolveNotificationNavigationFlags(queue, 't3', true), {
    hasNext: true,
    hasPrevious: true,
  });
  assert.deepEqual(resolveNotificationNavigationFlags([makeTrack('solo')], 'solo', false), {
    hasNext: false,
    hasPrevious: false,
  });

  assert.deepEqual(
    buildPlaybackNotificationPayload({
      title: 'Track 1',
      artist: 'Artist 1',
      album: ' Album ',
      artworkUri: 'file:///cover.jpg',
      duration: 180,
      elapsedTime: 240,
      speed: 1.25,
      state: 'playing',
    }),
    {
      title: 'Track 1',
      artist: 'Artist 1',
      album: 'Album',
      artwork: 'file:///cover.jpg',
      duration: 180,
      elapsedTime: 180,
      speed: 1.25,
      state: 'playing',
      skipInterval: 15,
    },
  );
  assert.deepEqual(
    buildPlaybackNotificationPayload({
      title: 'Track 2',
      artist: 'Artist 2',
      duration: -5,
      elapsedTime: -10,
      speed: 0,
      state: 'paused',
    }),
    {
      title: 'Track 2',
      artist: 'Artist 2',
      album: '',
      artwork: '',
      duration: 0,
      elapsedTime: 0,
      speed: 1,
      state: 'paused',
      skipInterval: 15,
    },
  );
});
