import type {
  BrowseMode,
  CollectionMode,
  ImportAudioAsset,
  LibraryGroup,
  LrcLine,
  Playlist,
  SortMode,
  Track,
  TrackBookmark,
} from './musicTypes';

const AUDIO_FILE_EXTENSIONS = new Set([
  'aac',
  'amr',
  'aiff',
  'aif',
  'aifc',
  'caf',
  'flac',
  'm4a',
  'm4b',
  'mp3',
  'mp4',
  'oga',
  'ogg',
  'opus',
  '3gp',
  '3g2',
  'wav',
]);

const METADATA_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

const AUDIO_EXTENSION_BY_MIME: Record<string, string> = {
  'application/ogg': '.ogg',
  'audio/aac': '.aac',
  'audio/aiff': '.aiff',
  'audio/amr': '.amr',
  'audio/flac': '.flac',
  'audio/m4a': '.m4a',
  'audio/mp4': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-aac': '.aac',
  'audio/x-aiff': '.aiff',
  'audio/x-caf': '.caf',
  'audio/x-flac': '.flac',
  'audio/x-m4a': '.m4a',
  'audio/x-wav': '.wav',
  'audio/3gpp': '.3gp',
  'audio/3gpp2': '.3g2',
};

export function isAudioFileName(name: string): boolean {
  const extension = name.split('.').pop()?.toLowerCase();
  return extension !== undefined && AUDIO_FILE_EXTENSIONS.has(extension);
}

/**
 * Strips Android SAF volume prefixes (such as `primary:` or `home:`) and
 * ensures extensionless MIME-identified audio files carry a usable extension.
 */
export function normalizeImportedFileName(rawName: string, mimeType?: string): string {
  const stripped = rawName
    .trim()
    .replace(/^(?:primary|home|[0-9a-f]{4}-[0-9a-f]{4}):/i, '')
    .trim();
  const baseName = stripped || rawName.trim() || 'audio';
  if (isAudioFileName(baseName)) return baseName;
  const normalizedMime = mimeType?.split(';', 1)[0]?.trim().toLowerCase();
  const extension = normalizedMime ? AUDIO_EXTENSION_BY_MIME[normalizedMime] : undefined;
  return extension && !baseName.includes('.') ? `${baseName}${extension}` : baseName;
}

export function isAudioAsset(asset: ImportAudioAsset): boolean {
  return (
    asset.mimeType?.toLowerCase().startsWith('audio/') === true ||
    isAudioFileName(asset.name)
  );
}

export function getTrackArtworkUri(track: Track): string | undefined {
  return track.customArtworkUri ?? track.artworkUri;
}

export function monotonicWallTime(): number {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

export function epochTime(): number {
  return Date.now();
}

export function isTrackBookmark(value: unknown): value is TrackBookmark {
  if (typeof value !== 'object' || value === null) return false;
  const bookmark = value as Partial<TrackBookmark>;
  return (
    typeof bookmark.id === 'string' &&
    typeof bookmark.label === 'string' &&
    typeof bookmark.position === 'number' &&
    Number.isFinite(bookmark.position) &&
    bookmark.position >= 0 &&
    typeof bookmark.createdAt === 'number' &&
    Number.isFinite(bookmark.createdAt)
  );
}

const METADATA_OVERRIDE_STRING_KEYS = new Set([
  'title',
  'artist',
  'album',
  'albumArtist',
  'composer',
  'genre',
  'year',
  'comments',
]);

const METADATA_OVERRIDE_INT_LIMITS: Record<string, { min: number; max: number }> = {
  bpm: { min: 1, max: 300 },
  trackNumber: { min: 1, max: 999 },
  discNumber: { min: 1, max: 999 },
};

function isValidMetadataOverrides(value: unknown): value is Track['metadataOverrides'] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === undefined) continue;
    if (METADATA_OVERRIDE_STRING_KEYS.has(key)) {
      if (typeof item !== 'string') return false;
      continue;
    }
    const limits = METADATA_OVERRIDE_INT_LIMITS[key];
    if (limits) {
      if (typeof item !== 'number' || !Number.isInteger(item) || item < limits.min || item > limits.max) {
        return false;
      }
      continue;
    }
    return false;
  }
  return true;
}

export function sanitizeMetadataOverrides(
  value: unknown,
): Track['metadataOverrides'] | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const cleaned: NonNullable<Track['metadataOverrides']> = {};
  if (typeof raw.title === 'string' && raw.title.trim()) cleaned.title = raw.title.trim();
  if (typeof raw.artist === 'string' && raw.artist.trim()) cleaned.artist = raw.artist.trim();
  if (typeof raw.album === 'string' && raw.album.trim()) cleaned.album = raw.album.trim();
  if (typeof raw.albumArtist === 'string' && raw.albumArtist.trim()) cleaned.albumArtist = raw.albumArtist.trim();
  if (typeof raw.composer === 'string' && raw.composer.trim()) cleaned.composer = raw.composer.trim();
  if (typeof raw.genre === 'string' && raw.genre.trim()) cleaned.genre = raw.genre.trim();
  if (typeof raw.year === 'string' && /^(19|20)\d{2}$/.test(raw.year.trim())) {
    cleaned.year = raw.year.trim();
  }
  if (typeof raw.comments === 'string' && raw.comments.trim()) cleaned.comments = raw.comments.trim();
  for (const [key, limits] of Object.entries(METADATA_OVERRIDE_INT_LIMITS)) {
    const candidate = raw[key];
    if (
      typeof candidate === 'number' &&
      Number.isInteger(candidate) &&
      candidate >= limits.min &&
      candidate <= limits.max
    ) {
      (cleaned as Record<string, unknown>)[key] = candidate;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

const finiteNonNegative = (item: unknown): item is number =>
  typeof item === 'number' && Number.isFinite(item) && item >= 0;

const optionalFiniteNonNegative = (item: unknown): item is number | undefined =>
  item === undefined || finiteNonNegative(item);

export function isTrack(value: unknown): value is Track {
  if (typeof value !== 'object' || value === null) return false;
  const track = value as Partial<Track>;
  return (
    typeof track.id === 'string' &&
    track.id.trim().length > 0 &&
    typeof track.uri === 'string' &&
    track.uri.trim().length > 0 &&
    typeof track.fileName === 'string' &&
    typeof track.title === 'string' &&
    typeof track.artist === 'string' &&
    (track.unavailable === undefined || typeof track.unavailable === 'boolean') &&
    (track.unavailableReason === undefined ||
      track.unavailableReason === 'missing' ||
      track.unavailableReason === 'permission' ||
      track.unavailableReason === 'unsupported') &&
    (track.favorite === undefined || typeof track.favorite === 'boolean') &&
    (track.bookmarks === undefined ||
      (Array.isArray(track.bookmarks) && track.bookmarks.every(isTrackBookmark))) &&
    (track.replayGainDb === undefined ||
      (typeof track.replayGainDb === 'number' &&
        Number.isFinite(track.replayGainDb) &&
        track.replayGainDb >= -30 &&
        track.replayGainDb <= 24)) &&
    (track.artworkUri === undefined || typeof track.artworkUri === 'string') &&
    (track.customArtworkUri === undefined || typeof track.customArtworkUri === 'string') &&
    optionalFiniteNonNegative(track.duration) &&
    (track.lyrics === undefined || typeof track.lyrics === 'string') &&
    optionalFiniteNonNegative(track.playCount) &&
    optionalFiniteNonNegative(track.lastPlayedAt) &&
    optionalFiniteNonNegative(track.listeningSeconds) &&
    (track.dailyListening === undefined ||
      (typeof track.dailyListening === 'object' &&
        track.dailyListening !== null &&
        Object.values(track.dailyListening).every(finiteNonNegative))) &&
    optionalFiniteNonNegative(track.completedCount) &&
    optionalFiniteNonNegative(track.skippedCount) &&
    optionalFiniteNonNegative(track.firstPlayedAt) &&
    (track.metadata === undefined ||
      (typeof track.metadata === 'object' &&
        track.metadata !== null &&
        Object.values(track.metadata).every((item) => typeof item === 'string'))) &&
    optionalFiniteNonNegative(track.metadataVersion) &&
    (track.album === undefined || typeof track.album === 'string') &&
    (track.albumArtist === undefined || typeof track.albumArtist === 'string') &&
    (track.composer === undefined || typeof track.composer === 'string') &&
    (track.genre === undefined || typeof track.genre === 'string') &&
    (track.year === undefined || typeof track.year === 'string') &&
    (track.bpm === undefined || (finiteNonNegative(track.bpm) && track.bpm <= 300)) &&
    (track.trackNumber === undefined || (Number.isInteger(track.trackNumber) && track.trackNumber > 0 && track.trackNumber <= 999)) &&
    (track.discNumber === undefined || (Number.isInteger(track.discNumber) && track.discNumber > 0 && track.discNumber <= 999)) &&
    (track.comments === undefined || typeof track.comments === 'string') &&
    (track.metadataOverrides === undefined || isValidMetadataOverrides(track.metadataOverrides)) &&
    (track.metadataLoaded === undefined || typeof track.metadataLoaded === 'boolean') &&
    (track.aiTags === undefined ||
      (Array.isArray(track.aiTags) &&
        track.aiTags.every(
          (tag) =>
            typeof tag === 'object' &&
            tag !== null &&
            (tag.category === 'genre' || tag.category === 'mood' || tag.category === 'theme') &&
            typeof tag.label === 'string' &&
            typeof tag.score === 'number' &&
            Number.isFinite(tag.score) &&
            tag.score >= 0,
        ))) &&
    optionalFiniteNonNegative(track.aiAnalyzedAt) &&
    optionalFiniteNonNegative(track.aiAnalysisVersion) &&
    (track.aiError === undefined || typeof track.aiError === 'string') &&
    finiteNonNegative(track.addedAt)
  );
}

export function isPlaylist(value: unknown): value is Playlist {
  if (typeof value !== 'object' || value === null) return false;
  const playlist = value as Partial<Playlist>;
  return (
    typeof playlist.id === 'string' &&
    playlist.id.trim().length > 0 &&
    typeof playlist.name === 'string' &&
    playlist.name.trim().length > 0 &&
    Array.isArray(playlist.trackIds) &&
    playlist.trackIds.every((id) => typeof id === 'string') &&
    finiteNonNegative(playlist.createdAt) &&
    finiteNonNegative(playlist.updatedAt) &&
    (playlist.generatedByAi === undefined || typeof playlist.generatedByAi === 'boolean')
  );
}

export function trackDetails(fileName: string): { title: string; artist: string } {
  const name = fileName.replace(/\.[^.]+$/, '');
  const separator = name.match(/\s[-–—]\s/);
  if (!separator || separator.index === undefined) {
    return { title: name || fileName, artist: 'Unknown artist' };
  }
  return {
    artist: name.slice(0, separator.index).trim() || 'Unknown artist',
    title: name.slice(separator.index + separator[0].length).trim() || name,
  };
}

export function shuffleTracks(tracksToShuffle: Track[]): Track[] {
  const shuffled = [...tracksToShuffle];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
  }
  return shuffled;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export function isPickerCancelled(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return (
    error.code === 'ERR_CANCELED' ||
    error.code === 'ERR_DOCUMENT_PICKER_CANCELED' ||
    error.code === 'DOCUMENT_PICKER_CANCELED'
  );
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const wholeSeconds = Math.floor(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = (wholeSeconds % 60).toString().padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${remainder}`;
  }
  const minutesOnly = Math.floor(wholeSeconds / 60);
  return `${minutesOnly}:${remainder}`;
}

export function compareMetadataValues(first: string, second: string): number {
  return METADATA_COLLATOR.compare(first, second);
}

const NUMERIC_SORT_MODES = new Set<SortMode>(['track', 'disc', 'bpm', 'year']);

function leadingSortNumber(value: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)/.exec(value);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

export function compareSortValues(
  first: string,
  second: string,
  sortMode: SortMode,
  sortDirection: 'ascending' | 'descending',
): number {
  const firstTrimmed = first.trim();
  const secondTrimmed = second.trim();
  if (!firstTrimmed && !secondTrimmed) return 0;
  if (!firstTrimmed) return 1;
  if (!secondTrimmed) return -1;

  let comparison = 0;
  if (NUMERIC_SORT_MODES.has(sortMode)) {
    const firstNum = leadingSortNumber(firstTrimmed);
    const secondNum = leadingSortNumber(secondTrimmed);
    if (firstNum !== null && secondNum !== null && firstNum !== secondNum) {
      comparison = firstNum - secondNum;
    } else if (firstNum !== null && secondNum === null) {
      comparison = -1;
    } else if (firstNum === null && secondNum !== null) {
      comparison = 1;
    } else {
      comparison = METADATA_COLLATOR.compare(firstTrimmed, secondTrimmed);
    }
  } else {
    comparison = METADATA_COLLATOR.compare(firstTrimmed, secondTrimmed);
  }
  return comparison * (sortDirection === 'ascending' ? 1 : -1);
}

export function trackSortValue(track: Track, sortMode: SortMode): string {
  if (sortMode.startsWith('metadata:')) {
    return track.metadata?.[sortMode.slice('metadata:'.length)] ?? '';
  }
  switch (sortMode) {
    case 'name': return track.title;
    case 'artist': return track.artist;
    case 'album': return track.album ?? track.metadata?.Album ?? '';
    case 'albumArtist': return track.albumArtist ?? track.metadata?.['Album artist'] ?? '';
    case 'composer': return track.composer ?? track.metadata?.Composer ?? '';
    case 'genre':
      return track.aiTags?.find((tag) => tag.category === 'genre')?.label ?? track.genre ?? track.metadata?.Genre ?? '';
    case 'year': return track.year ?? track.metadata?.Date ?? '';
    case 'track': return track.trackNumber?.toString() ?? track.metadata?.Track ?? '';
    case 'disc': return track.discNumber?.toString() ?? track.metadata?.Disc ?? '';
    case 'bpm': return track.bpm?.toString() ?? track.metadata?.BPM ?? '';
    case 'dateAdded': return '';
    default: return track.metadata?.[sortMode] ?? '';
  }
}

export function groupSortValue(
  group: LibraryGroup,
  sortMode: SortMode,
  browseMode: BrowseMode,
): string {
  if (sortMode.startsWith('metadata:')) {
    return group.metadata[sortMode.slice('metadata:'.length)] ?? '';
  }
  if (sortMode === 'dateAdded') return '';
  if (sortMode === 'name') return group.title;
  const representative = group.tracks[0];
  switch (sortMode) {
    case 'artist':
      if (browseMode === 'albums') return group.subtitle;
      if (browseMode === 'artists') return group.title;
      return representative?.artist ?? group.metadata.Artist ?? '';
    case 'album':
      if (browseMode === 'albums') return group.title;
      return representative?.album ?? group.metadata.Album ?? '';
    case 'albumArtist':
      return representative?.albumArtist ?? group.metadata['Album artist'] ?? (browseMode === 'albums' ? group.subtitle : '');
    case 'composer':
      if (browseMode === 'composers') return group.title;
      return representative?.composer ?? group.metadata.Composer ?? '';
    case 'genre':
      if (browseMode === 'genres') return group.title;
      return representative?.genre ?? group.metadata.Genre ?? '';
    case 'year':
      return representative?.year ?? group.metadata.Date ?? '';
    case 'track':
      return representative?.trackNumber?.toString() ?? group.metadata.Track ?? '';
    case 'disc':
      return representative?.discNumber?.toString() ?? group.metadata.Disc ?? '';
    case 'bpm':
      return representative?.bpm?.toString() ?? group.metadata.BPM ?? '';
    default:
      return group.metadata[sortMode] ?? '';
  }
}

export function groupDetails(
  track: Track,
  mode: CollectionMode,
): { id: string; title: string; subtitle: string } | null {
  const aiCategory =
    mode === 'genres'
      ? 'genre'
      : mode === 'moods'
        ? 'mood'
        : mode === 'themes'
          ? 'theme'
          : null;
  const aiTag =
    aiCategory &&
    track.aiTags
      ?.filter((tag) => tag.category === aiCategory)
      .sort((first, second) => second.score - first.score)[0];
  if ((mode === 'moods' || mode === 'themes') && !aiTag) return null;

  const title = (() => {
    switch (mode) {
      case 'albums':
        return track.album?.trim() || 'Unknown album';
      case 'artists':
        return track.artist.trim() || 'Unknown artist';
      case 'composers':
        return track.composer?.trim() || 'Unknown composer';
      case 'genres':
        return aiTag?.label || track.genre?.trim() || 'Unknown genre';
      case 'moods':
      case 'themes':
        return aiTag?.label ?? '';
    }
  })();
  const albumArtist =
    track.albumArtist?.trim() || track.artist.trim() || 'Unknown artist';
  const identity =
    mode === 'albums'
      ? [mode, title.toLocaleLowerCase(), albumArtist.toLocaleLowerCase()]
      : [mode, title.toLocaleLowerCase()];

  return {
    id: JSON.stringify(identity),
    title,
    subtitle: mode === 'albums' ? albumArtist : '',
  };
}

export function parseLocalDayTimestamp(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const dateOfMonth = Number(match[3]);
  const parsed = new Date(year, month - 1, dateOfMonth);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== dateOfMonth
  ) {
    return null;
  }
  return parsed.getTime();
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizedBasename(value: string): string {
  const withoutQuery = safeDecodeUriComponent(value.trim())
    .replace(/\\/g, '/')
    .split(/[?#]/)[0]
    .toLocaleLowerCase();
  return withoutQuery.split('/').pop() ?? withoutQuery;
}

export type M3uMatchResult =
  | { track: Track; matchType: 'sourceUri' | 'uri' | 'fileName' | 'basename' | 'extinf'; ambiguous: false }
  | { track: undefined; matchType: 'ambiguous'; ambiguous: true; candidates: Track[] }
  | { track: undefined; matchType: 'none'; ambiguous: false };

function normalizedTrackDisplayTitle(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

export function matchM3uLibraryEntryDetailed(
  entry: string,
  tracks: Track[],
  extinfTitle?: string,
): M3uMatchResult {
  const trimmed = entry.trim();
  if (!trimmed) return { track: undefined, matchType: 'none', ambiguous: false };

  const rawLower = trimmed.toLocaleLowerCase();
  const decodedLower = safeDecodeUriComponent(trimmed).toLocaleLowerCase();
  const rawName = rawLower.replace(/\\/g, '/').split(/[?#]/)[0].split('/').pop() ?? rawLower;
  const decodedName = normalizedBasename(trimmed);

  const bySource = tracks.find((track) => {
    const source = track.sourceUri?.toLocaleLowerCase();
    return source === rawLower || source === decodedLower;
  });
  if (bySource) return { track: bySource, matchType: 'sourceUri', ambiguous: false };

  const byUri = tracks.find((track) => {
    const uri = track.uri.toLocaleLowerCase();
    return uri === rawLower || uri === decodedLower;
  });
  if (byUri) return { track: byUri, matchType: 'uri', ambiguous: false };

  const exactFileMatches = tracks.filter((track) => {
    const fileName = track.fileName.toLocaleLowerCase();
    return fileName === rawLower || fileName === decodedLower;
  });
  if (exactFileMatches.length === 1) {
    return { track: exactFileMatches[0], matchType: 'fileName', ambiguous: false };
  }

  const basenameMatches = exactFileMatches.length > 1
    ? exactFileMatches
    : tracks.filter((track) => {
        const fileName = track.fileName.toLocaleLowerCase();
        const sourceBasename = track.sourceUri ? normalizedBasename(track.sourceUri) : '';
        return (
          (rawName.length > 0 && fileName === rawName) ||
          (decodedName.length > 0 && fileName === decodedName) ||
          (decodedName.length > 0 && sourceBasename === decodedName)
        );
      });

  if (basenameMatches.length === 1) {
    return { track: basenameMatches[0], matchType: 'basename', ambiguous: false };
  }

  if (basenameMatches.length > 1) {
    const normalizedHint = extinfTitle ? normalizedTrackDisplayTitle(extinfTitle) : '';
    if (normalizedHint) {
      const hintMatches = basenameMatches.filter((track) => {
        const combined = normalizedTrackDisplayTitle(`${track.artist} - ${track.title}`);
        const titleOnly = normalizedTrackDisplayTitle(track.title);
        return combined === normalizedHint || titleOnly === normalizedHint;
      });
      if (hintMatches.length === 1) {
        return { track: hintMatches[0], matchType: 'extinf', ambiguous: false };
      }
    }
    return {
      track: undefined,
      matchType: 'ambiguous',
      ambiguous: true,
      candidates: basenameMatches,
    };
  }

  return { track: undefined, matchType: 'none', ambiguous: false };
}

export function matchM3uLibraryEntry(
  entry: string,
  tracks: Track[],
): Track | undefined {
  const result = matchM3uLibraryEntryDetailed(entry, tracks);
  if (result.track) return result.track;
  return result.matchType === 'ambiguous' ? result.candidates[0] : undefined;
}

/**
 * Parses `[mm:ss.xx]` LRC timestamps into sorted timed lyric entries.
 */
export function parseLrcLyrics(lyricsText: string | undefined): LrcLine[] {
  if (!lyricsText) return [];
  const entries: LrcLine[] = [];
  const tagPattern = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const rawLine of lyricsText.split(/\r?\n/)) {
    const matches = [...rawLine.matchAll(tagPattern)];
    if (matches.length === 0) continue;
    const text = rawLine.replace(tagPattern, '').trim();
    if (!text) continue;
    for (const match of matches) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      if (seconds >= 60) continue;
      const fracRaw = match[3] ?? '0';
      const fraction =
        fracRaw.length === 3
          ? Number(fracRaw) / 1000
          : fracRaw.length === 2
            ? Number(fracRaw) / 100
            : Number(fracRaw) / 10;
      const time = minutes * 60 + seconds + fraction;
      if (Number.isFinite(time) && time >= 0) {
        entries.push({ time, text });
      }
    }
  }
  return entries.sort((first, second) => first.time - second.time);
}

export function findActiveLrcIndex(lines: LrcLine[], currentTime: number): number {
  if (lines.length === 0 || !Number.isFinite(currentTime) || currentTime < 0) {
    return -1;
  }
  let activeIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].time <= currentTime + 0.05) {
      activeIndex = index;
    } else {
      break;
    }
  }
  return activeIndex;
}

export function parseReplayGainDb(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(-24, Math.min(18, value));
  }
  if (typeof value !== 'string') return undefined;
  const match = /([+-]?\d+(?:\.\d+)?)\s*(?:db)?/i.exec(value.trim());
  if (!match) return undefined;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.max(-24, Math.min(18, parsed));
}

export function replayGainToLinear(db: number | undefined): number {
  if (db === undefined || !Number.isFinite(db)) return 1;
  return Math.max(0.05, Math.min(4, Math.pow(10, db / 20)));
}

export function insertTrackNextInQueue(
  queue: Track[],
  currentTrackId: string | null,
  track: Track,
): Track[] {
  if (track.unavailable === true) return queue;
  const filtered = queue.filter((item) => item.id !== track.id && item.unavailable !== true);
  if (!currentTrackId) return [track, ...filtered];
  const currentIndex = filtered.findIndex((item) => item.id === currentTrackId);
  if (currentIndex < 0) return [track, ...filtered];
  return [
    ...filtered.slice(0, currentIndex + 1),
    track,
    ...filtered.slice(currentIndex + 1),
  ];
}

export function normalizeAbLoopBounds(
  pointA: number | null,
  pointB: number | null,
  duration: number,
): { a: number; b: number } | null {
  if (
    pointA === null ||
    pointB === null ||
    !Number.isFinite(pointA) ||
    !Number.isFinite(pointB)
  ) {
    return null;
  }
  const maxEnd = duration > 0 ? duration : Math.max(pointA, pointB);
  const clampedA = Math.max(0, Math.min(pointA, maxEnd));
  const clampedB = Math.max(0, Math.min(pointB, maxEnd));
  const a = Math.min(clampedA, clampedB);
  const b = Math.max(clampedA, clampedB);
  if (b - a < 0.25) return null;
  return { a, b };
}
