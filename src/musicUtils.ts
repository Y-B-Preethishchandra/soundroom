import type {
  BrowseMode,
  CollectionMode,
  ImportAudioAsset,
  LibraryGroup,
  Playlist,
  SortMode,
  Track,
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

export function isTrack(value: unknown): value is Track {
  if (typeof value !== 'object' || value === null) return false;
  const track = value as Partial<Track>;
  const finiteNonNegative = (item: unknown) =>
    typeof item === 'number' && Number.isFinite(item) && item >= 0;
  const optionalFiniteNonNegative = (item: unknown) =>
    item === undefined || finiteNonNegative(item);
  return (
    typeof track.id === 'string' &&
    typeof track.uri === 'string' &&
    typeof track.fileName === 'string' &&
    typeof track.title === 'string' &&
    typeof track.artist === 'string' &&
    (track.unavailable === undefined || typeof track.unavailable === 'boolean') &&
    (track.unavailableReason === undefined ||
      track.unavailableReason === 'missing' ||
      track.unavailableReason === 'permission' ||
      track.unavailableReason === 'unsupported') &&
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
    (track.metadataOverrides === undefined ||
      (typeof track.metadataOverrides === 'object' &&
        track.metadataOverrides !== null &&
        Object.values(track.metadataOverrides).every(
          (value) => typeof value === 'string' || typeof value === 'number',
        ))) &&
    (track.metadataLoaded === undefined || typeof track.metadataLoaded === 'boolean') &&
    (track.aiTags === undefined ||
      (Array.isArray(track.aiTags) &&
        track.aiTags.every(
          (tag) =>
            typeof tag === 'object' &&
            tag !== null &&
            (tag.category === 'genre' || tag.category === 'mood' || tag.category === 'theme') &&
            typeof tag.label === 'string' &&
            typeof tag.score === 'number',
        ))) &&
    (track.aiAnalyzedAt === undefined || typeof track.aiAnalyzedAt === 'number') &&
    (track.aiAnalysisVersion === undefined || typeof track.aiAnalysisVersion === 'number') &&
    (track.aiError === undefined || typeof track.aiError === 'string') &&
    typeof track.addedAt === 'number'
  );
}

export function isPlaylist(value: unknown): value is Playlist {
  if (typeof value !== 'object' || value === null) return false;
  const playlist = value as Partial<Playlist>;
  return (
    typeof playlist.id === 'string' &&
    typeof playlist.name === 'string' &&
    Array.isArray(playlist.trackIds) &&
    playlist.trackIds.every((id) => typeof id === 'string') &&
    typeof playlist.createdAt === 'number' &&
    typeof playlist.updatedAt === 'number' &&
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

export function trackSortValue(track: Track, sortMode: SortMode): string {
  if (sortMode.startsWith('metadata:')) {
    return track.metadata?.[sortMode.slice('metadata:'.length)] ?? '';
  }
  switch (sortMode) {
    case 'name': return track.title;
    case 'artist': return track.artist;
    case 'album': return track.album ?? '';
    case 'albumArtist': return track.albumArtist ?? '';
    case 'composer': return track.composer ?? '';
    case 'genre':
      return track.aiTags?.find((tag) => tag.category === 'genre')?.label ?? track.genre ?? '';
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
    return group.metadata[sortMode.slice('metadata:'.length)] ?? group.title;
  }
  if (sortMode === 'dateAdded') return '';
  if (sortMode === 'name') return group.title;
  if (sortMode === 'artist' && browseMode === 'albums') return group.subtitle;
  const fieldBySortMode: Partial<Record<SortMode, string>> = {
    artist: 'Artist',
    album: 'Album',
    albumArtist: 'Album artist',
    composer: 'Composer',
    genre: 'Genre',
    year: 'Date',
    track: 'Track',
    disc: 'Disc',
    bpm: 'BPM',
  };
  const field = fieldBySortMode[sortMode];
  return (field && group.metadata[field]) || group.title;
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

export function matchM3uLibraryEntry(
  entry: string,
  tracks: Track[],
): Track | undefined {
  const trimmed = entry.trim();
  if (!trimmed) return undefined;

  const rawLower = trimmed.toLocaleLowerCase();
  const decodedLower = safeDecodeUriComponent(trimmed).toLocaleLowerCase();
  const rawName = rawLower.replace(/\\/g, '/').split(/[?#]/)[0].split('/').pop() ?? rawLower;
  const decodedName = normalizedBasename(trimmed);

  return (
    tracks.find((track) => {
      const source = track.sourceUri?.toLocaleLowerCase();
      return source === rawLower || source === decodedLower;
    }) ??
    tracks.find((track) => {
      const uri = track.uri.toLocaleLowerCase();
      return uri === rawLower || uri === decodedLower;
    }) ??
    tracks.find((track) => {
      const fileName = track.fileName.toLocaleLowerCase();
      return fileName === rawLower || fileName === decodedLower;
    }) ??
    tracks.find((track) => {
      const fileName = track.fileName.toLocaleLowerCase();
      return (
        (rawName.length > 0 && fileName === rawName) ||
        (decodedName.length > 0 && fileName === decodedName)
      );
    }) ??
    tracks.find(
      (track) =>
        Boolean(track.sourceUri) &&
        decodedName.length > 0 &&
        normalizedBasename(track.sourceUri ?? '') === decodedName,
    )
  );
}
