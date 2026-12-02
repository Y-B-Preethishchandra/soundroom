import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import { Platform } from 'react-native';
import { Reader } from 'jsmediatags/dist/jsmediatags.min.js';
import BlobFileReader from 'jsmediatags/build2/BlobFileReader';
import MediaFileReader from 'jsmediatags/build2/MediaFileReader';

import type { Track, TrackMetadata } from './musicTypes';
import { parseLrcLyrics, parseReplayGainDb } from './musicUtils';
import { saveWebArtwork } from '../webAudioLibrary';
import { withTimeout } from './withTimeout';

export const TRACK_METADATA_VERSION = 6;

const ARTWORK_FOLDER = 'soundroom-artwork';
const MAX_ARTWORK_BYTES = 12 * 1024 * 1024;
const MAX_METADATA_RANGE_BYTES = 16 * 1024 * 1024;
const METADATA_READ_TIMEOUT_MS = 15_000;

type MetadataBlobReader = new (blob: Blob) => unknown;
type MetadataReaderCallbacks = {
  onSuccess: () => void;
  onError?: (error: unknown) => void;
};
type ParsedAudioTags = {
  type?: string;
  version?: string;
  tags: Record<string, unknown>;
};
type AudioArtwork = {
  data: number[];
  format: string;
};

const TAG_FIELDS: { label: string; aliases: string[] }[] = [
  { label: 'Title', aliases: ['title', 'TIT2', 'TT2', '©nam'] },
  { label: 'Artist', aliases: ['artist', 'TPE1', 'TP1', '©ART'] },
  { label: 'Album', aliases: ['album', 'TALB', 'TAL', '©alb'] },
  { label: 'Album artist', aliases: ['album artist', 'TPE2', 'TP2', 'aART'] },
  { label: 'Composer', aliases: ['composer', 'TCOM', 'TCM', '©wrt', 'soco'] },
  { label: 'Genre', aliases: ['genre', 'TCON', 'TCO', '©gen'] },
  { label: 'Date', aliases: ['date', 'year', 'TDRC', 'TYER', 'TYE', 'TDRL', '©day'] },
  { label: 'Track', aliases: ['track', 'TRCK', 'TRK', 'trkn'] },
  { label: 'Disc', aliases: ['disc', 'disk', 'TPOS', 'TPA'] },
  { label: 'BPM', aliases: ['bpm', 'TBPM', 'TBP', 'tmpo'] },
  { label: 'Comment', aliases: ['comment', 'COMM', 'COM', '©cmt'] },
  { label: 'Lyrics', aliases: ['lyrics', 'USLT', 'ULT', '©lyr'] },
  { label: 'Subtitle', aliases: ['subtitle', 'TIT3', 'TT3'] },
  { label: 'Publisher', aliases: ['publisher', 'TPUB', 'TPB'] },
  { label: 'Copyright', aliases: ['copyright', 'TCOP', 'TCR', 'cprt'] },
  { label: 'Encoded by', aliases: ['encoded by', 'TENC', 'TEN', '©enc'] },
  { label: 'Encoding tool', aliases: ['©too'] },
  { label: 'Conductor', aliases: ['conductor', 'TPE3', 'TP3'] },
  { label: 'Remixer', aliases: ['remixer', 'TPE4', 'TP4'] },
  { label: 'Lyricist', aliases: ['lyricist', 'TEXT', 'TXT', 'TOLY', 'TOL'] },
  { label: 'Language', aliases: ['language', 'TLAN', 'TLA'] },
  { label: 'ISRC', aliases: ['isrc', 'TSRC', 'TRC'] },
  { label: 'Grouping', aliases: ['grouping', 'TIT1', 'TT1', '©grp'] },
  { label: 'Mood', aliases: ['mood', 'TMOO'] },
  { label: 'Initial key', aliases: ['initial key', 'TKEY', 'TKE'] },
  { label: 'Original artist', aliases: ['original artist', 'TOPE', 'TOA'] },
  { label: 'Original album', aliases: ['original album', 'TOAL', 'TOT'] },
  { label: 'Original release date', aliases: ['TORY', 'TOR'] },
  { label: 'Media type', aliases: ['media type', 'TMED', 'TMT', 'stik'] },
  { label: 'File type', aliases: ['file type', 'TFLT', 'TFT'] },
  { label: 'Album sort title', aliases: ['TSOA', 'TSA', 'soaa'] },
  { label: 'Artist sort name', aliases: ['TSOP', 'TSO2', 'TSO', 'soar'] },
  { label: 'Title sort name', aliases: ['TSOT', 'TST', 'sonm'] },
  { label: 'Recording dates', aliases: ['TRDA', 'TRD'] },
  { label: 'Recording time', aliases: ['TIME', 'TIM'] },
  { label: 'Recording location', aliases: ['TXXX:LOCATION'] },
  { label: 'Website', aliases: ['WOAR', 'WAR', 'WAF', 'WAS', 'WORS'] },
  { label: 'Publisher website', aliases: ['WPUB', 'WPB'] },
  { label: 'Copyright website', aliases: ['WCOP', 'WCP'] },
];

const TAG_ALIAS_LABELS = new Map(
  TAG_FIELDS.flatMap(({ label, aliases }) =>
    aliases.map((alias) => [alias.toLowerCase(), label] as const),
  ),
);
const metadataReaders = new WeakMap<object, ExpoFileReader>();

function isReadableAudioFile(file: unknown): file is File | Blob {
  return (
    file instanceof File ||
    (typeof Blob !== 'undefined' && file instanceof Blob)
  );
}

class ExpoFileReader extends MediaFileReader {
  private file: File | Blob;
  private handle: FileHandle | null = null;
  private readQueue: Promise<void> = Promise.resolve();
  private chunks: { offset: number; bytes: Uint8Array }[] = [];

  constructor(file: unknown) {
    super(file);
    if (!isReadableAudioFile(file)) {
      throw new Error('The audio file is not available for metadata reading.');
    }
    this.file = file;
    metadataReaders.set(file, this);
  }

  close() {
    this.handle?.close();
    this.handle = null;
    this.chunks = [];
  }

  _init(callbacks: MetadataReaderCallbacks) {
    if (!(this.file instanceof File)) {
      this._size = this.file.size;
      callbacks.onSuccess();
      return;
    }

    try {
      this.handle = this.file.open(FileMode.ReadOnly);
      this._size = this.handle.size ?? this.file.size;
      callbacks.onSuccess();
    } catch (error) {
      callbacks.onError?.(error);
    }
  }

  loadRange(range: [number, number], callbacks: MetadataReaderCallbacks) {
    void (async () => {
      try {
        const [start, end] = range;
        const length = end - start + 1;
        if (
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          length <= 0 ||
          length > MAX_METADATA_RANGE_BYTES
        ) {
          throw new RangeError('The audio metadata block is too large or invalid.');
        }

        let bytes: Uint8Array;
        if (this.file instanceof File) {
          const handle = this.handle;
          if (!handle) throw new Error('The audio file handle is closed.');
          const read = this.readQueue.then(async () => {
            if (this.handle !== handle) {
              throw new Error('The audio file handle is closed.');
            }
            handle.offset = start;
            return handle.readBytes(length);
          });
          this.readQueue = read.then(
            () => undefined,
            () => undefined,
          );
          bytes = await read;
        } else {
          bytes = new Uint8Array(await this.file.slice(start, end + 1).arrayBuffer());
        }
        if (bytes.length !== length) {
          throw new Error('The audio file ended before its metadata could be read.');
        }
        this.chunks.push({ offset: start, bytes });
        callbacks.onSuccess();
      } catch (error) {
        callbacks.onError?.(error);
      }
    })();
  }

  getByteAt(offset: number) {
    const chunk = this.chunks.find(
      (item) => offset >= item.offset && offset < item.offset + item.bytes.length,
    );
    if (!chunk) throw new RangeError(`Audio metadata byte ${offset} was not loaded.`);
    return chunk.bytes[offset - chunk.offset];
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function fallbackTrackMetadata(
  file: Blob | File,
  fallback: Pick<Track, 'title' | 'artist'>,
  metadataLoaded = true,
): TrackMetadata {
  let fileSize = 0;
  let mimeType: string | null = null;
  try {
    fileSize = file.size ?? 0;
  } catch {
    fileSize = 0;
  }
  try {
    mimeType = file.type || null;
  } catch {
    mimeType = null;
  }
  const metadata: Record<string, string> = {
    Title: fallback.title,
    Artist: fallback.artist,
    ...(fileSize > 0 ? { 'File size': formatFileSize(fileSize) } : {}),
  };
  if (mimeType) metadata['MIME type'] = mimeType;
  return {
    ...fallback,
    metadata,
    metadataVersion: metadataLoaded ? TRACK_METADATA_VERSION : 0,
    metadataLoaded,
  };
}

export async function saveTrackArtwork(
  trackId: string,
  artwork: AudioArtwork,
  makeWebObjectUrl: (blob: Blob) => string,
  cleanupFiles?: File[],
): Promise<string | undefined> {
  const format = artwork.format.toLowerCase().trim();
  const mimeType =
    format === 'jpg' || format === 'jpeg' || format === 'image/jpg' || format === 'image/jpeg'
      ? 'image/jpeg'
      : format === 'png' || format === 'image/png'
        ? 'image/png'
        : format === 'gif' || format === 'image/gif'
          ? 'image/gif'
          : format === 'webp' || format === 'image/webp'
            ? 'image/webp'
            : null;
  if (!mimeType) return undefined;

  const bytes = Uint8Array.from(artwork.data);
  if (Platform.OS === 'web') {
    const blob = new Blob([bytes], { type: mimeType });
    await saveWebArtwork(trackId, blob);
    return makeWebObjectUrl(blob);
  }

  const extension = mimeType.slice('image/'.length).replace('jpeg', 'jpg');
  const directory = new Directory(Paths.document, ARTWORK_FOLDER);
  directory.create({ intermediates: true, idempotent: true });
  const imageFile = new File(directory, `${trackId}.${extension}`);
  const existedBeforeWrite = imageFile.exists;
  if (!existedBeforeWrite) {
    imageFile.create({ intermediates: true, overwrite: true });
    cleanupFiles?.push(imageFile);
  }
  try {
    await imageFile.write(bytes);
    return imageFile.uri;
  } catch (error) {
    if (!existedBeforeWrite && imageFile.exists) imageFile.delete();
    if (!existedBeforeWrite && cleanupFiles) {
      const fileIndex = cleanupFiles.indexOf(imageFile);
      if (fileIndex >= 0) cleanupFiles.splice(fileIndex, 1);
    }
    throw error;
  }
}

function releaseMetadataReader(file: object) {
  const reader = metadataReaders.get(file);
  try {
    if (reader instanceof ExpoFileReader) reader.close();
  } finally {
    metadataReaders.delete(file);
  }
}

function readAudioTags(file: File | Blob): Promise<ParsedAudioTags> {
  const operation = new Promise<ParsedAudioTags>((resolve, reject) => {
    try {
      const FileReader: MetadataBlobReader =
        Platform.OS === 'web' ? BlobFileReader : ExpoFileReader;
      new Reader(file)
        .setFileReader(FileReader)
        .read({
          onSuccess: (result) => {
            try {
              releaseMetadataReader(file);
              resolve(result);
            } catch (error) {
              reject(error);
            }
          },
          onError: (error) => {
            try {
              releaseMetadataReader(file);
              reject(error);
            } catch (releaseError) {
              reject(releaseError);
            }
          },
        });
    } catch (error) {
      try {
        releaseMetadataReader(file);
        reject(error);
      } catch (releaseError) {
        reject(releaseError);
      }
    }
  });

  return withTimeout(
    operation,
    METADATA_READ_TIMEOUT_MS,
    'Reading audio tags timed out.',
    () => releaseMetadataReader(file),
  );
}

export async function readTrackMetadata(
  file: File | Blob,
  fallback: Pick<Track, 'title' | 'artist'>,
  trackId: string,
  makeWebObjectUrl: (blob: Blob) => string,
  cleanupFiles?: File[],
): Promise<TrackMetadata> {
  const parsed = await readAudioTags(file);
  let fileSize = 0;
  let mimeType: string | null = null;
  try {
    fileSize = file.size ?? 0;
  } catch {
    fileSize = 0;
  }
  try {
    mimeType = file.type || null;
  } catch {
    mimeType = null;
  }
  const { tags } = parsed;
  const picture =
    typeof tags.picture === 'object' && tags.picture !== null
      ? tags.picture as Partial<AudioArtwork>
      : undefined;
  const tagText = (value: unknown): string | undefined => {
    if (typeof value === 'string') return value.trim() || undefined;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) {
      if (value.every((item) => typeof item === 'number')) return undefined;
      return value.map(tagText).filter((entry): entry is string => Boolean(entry)).join('; ');
    }
    if (typeof value === 'object' && value !== null) {
      if ('data' in value) return tagText(value.data);
      const record = value as Record<string, unknown>;
      const position = record.track ?? record.disk;
      if (typeof position === 'number') {
        const total = typeof record.total === 'number' ? ` of ${record.total}` : '';
        return `${position}${total}`;
      }
    }
    return undefined;
  };
  const findTag = (aliases: string[]) => {
    for (const alias of aliases) {
      const match = Object.keys(tags).find((key) => key.toLowerCase() === alias.toLowerCase());
      if (match) {
        const value = tagText(tags[match]);
        if (value) return value;
      }
    }
    return undefined;
  };
  const metadata: Record<string, string> = {};
  for (const { label, aliases } of TAG_FIELDS) {
    const value = findTag(aliases);
    if (value) metadata[label] = value;
  }

  const artist = metadata.Artist || fallback.artist;
  const title = metadata.Title || fallback.title;
  metadata.Title = title;
  metadata.Artist = artist;
  if (fileSize > 0) metadata['File size'] = formatFileSize(fileSize);
  if (mimeType) metadata['MIME type'] = mimeType;
  if (parsed.type) metadata['Tag format'] = parsed.type;
  if (parsed.version) metadata['Tag version'] = parsed.version;

  const knownAliases = new Set(
    TAG_FIELDS.flatMap(({ aliases }) => aliases.map((alias) => alias.toLowerCase())),
  );
  let rawReplayGain: unknown;
  let rawAlbumGain: unknown;
  for (const [key, rawValue] of Object.entries(tags)) {
    const tag = rawValue as { description?: unknown; data?: unknown } | null;
    const description =
      typeof tag?.description === 'string' ? tag.description.trim() : undefined;
    const normalizedKey = key.toLowerCase();
    const normalizedDesc = description?.toLowerCase();
    if (
      normalizedKey === 'replaygain_track_gain' ||
      normalizedKey === 'txxx:replaygain_track_gain' ||
      normalizedDesc === 'replaygain_track_gain'
    ) {
      rawReplayGain = tag && 'data' in tag ? tag.data : rawValue;
    } else if (
      normalizedKey === 'replaygain_album_gain' ||
      normalizedKey === 'txxx:replaygain_album_gain' ||
      normalizedDesc === 'replaygain_album_gain'
    ) {
      rawAlbumGain = tag && 'data' in tag ? tag.data : rawValue;
    }
    if (key.toLowerCase() === 'picture' || knownAliases.has(key.toLowerCase())) continue;
    const value = tagText(rawValue);
    if (!value) continue;
    const formattedKey = key.replace(/^(©|_)/, '').replace(/[_-]+/g, ' ').trim();
    const label =
      TAG_ALIAS_LABELS.get(key.toLowerCase()) ??
      (description && description.length > 0
        ? description
        : formattedKey || key);
    if (!(label in metadata)) metadata[label] = value;
  }

  const replayGainDb = parseReplayGainDb(rawReplayGain) ?? parseReplayGainDb(rawAlbumGain);
  let resolvedLyrics = metadata.Lyrics;
  if (
    Platform.OS !== 'web' &&
    file instanceof File &&
    file.uri &&
    !file.uri.startsWith('content://') &&
    parseLrcLyrics(resolvedLyrics).length === 0
  ) {
    const lrcUri = file.uri.replace(/\.[^/.?#]+(?=[?#]|$)/, '.lrc');
    if (lrcUri !== file.uri) {
      try {
        const lrcFile = new File(lrcUri);
        if (lrcFile.exists) {
          const sidecar = (await lrcFile.text()).trim();
          if (sidecar) {
            resolvedLyrics = sidecar;
            metadata.Lyrics = sidecar;
          }
        }
      } catch {
        // Sidecar .lrc lookup is best-effort.
      }
    }
  }

  const artworkUri =
    picture &&
    Array.isArray(picture.data) &&
    picture.data.length > 0 &&
    picture.data.length <= MAX_ARTWORK_BYTES &&
    picture.data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255) &&
    typeof picture.format === 'string'
      ? await saveTrackArtwork(
          trackId,
          { data: picture.data, format: picture.format },
          makeWebObjectUrl,
          cleanupFiles,
        )
      : undefined;

  return {
    title,
    artist,
    album: metadata.Album,
    albumArtist: metadata['Album artist'] || artist,
    composer: metadata.Composer,
    genre: metadata.Genre,
    lyrics: resolvedLyrics,
    replayGainDb,
    artworkUri,
    metadata,
    metadataVersion: TRACK_METADATA_VERSION,
    metadataLoaded: true,
  };
}
