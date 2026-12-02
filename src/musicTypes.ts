import type { MusicAiTag } from '../musicAiTypes';

export type TrackBookmark = {
  id: string;
  label: string;
  position: number;
  createdAt: number;
};

export type LrcLine = {
  time: number;
  text: string;
};

export type CustomEqualizerPreset = {
  id: string;
  name: string;
  bands: number[];
  routeName?: string;
};

export type Track = {
  id: string;
  fileName: string;
  title: string;
  artist: string;
  uri: string;
  sourceUri?: string;
  unavailable?: boolean;
  unavailableReason?: 'missing' | 'permission' | 'unsupported';
  favorite?: boolean;
  bookmarks?: TrackBookmark[];
  replayGainDb?: number;
  duration?: number;
  lyrics?: string;
  playCount?: number;
  lastPlayedAt?: number;
  listeningSeconds?: number;
  dailyListening?: Record<string, number>;
  completedCount?: number;
  skippedCount?: number;
  firstPlayedAt?: number;
  customArtworkUri?: string;
  artworkUri?: string;
  metadata?: Record<string, string>;
  metadataVersion?: number;
  album?: string;
  albumArtist?: string;
  composer?: string;
  genre?: string;
  year?: string;
  bpm?: number;
  trackNumber?: number;
  discNumber?: number;
  comments?: string;
  metadataOverrides?: Partial<
    Pick<
      Track,
      | 'title'
      | 'artist'
      | 'album'
      | 'albumArtist'
      | 'composer'
      | 'genre'
      | 'year'
      | 'bpm'
      | 'trackNumber'
      | 'discNumber'
      | 'comments'
    >
  >;
  metadataLoaded?: boolean;
  aiTags?: MusicAiTag[];
  aiAnalyzedAt?: number;
  aiAnalysisVersion?: number;
  aiError?: string;
  addedAt: number;
};

export type TrackMetadata = Pick<
  Track,
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'composer'
  | 'genre'
  | 'lyrics'
  | 'replayGainDb'
  | 'metadata'
  | 'metadataVersion'
  | 'metadataLoaded'
  | 'artworkUri'
>;

export type ImportAudioAsset = {
  name: string;
  mimeType?: string;
  uri?: string;
  sourceUri?: string;
  file?: Blob;
};

export type BrowseMode =
  | 'songs'
  | 'recent'
  | 'mostPlayed'
  | 'albums'
  | 'artists'
  | 'composers'
  | 'genres'
  | 'moods'
  | 'themes'
  | 'playlists';

export type CollectionMode = Exclude<
  BrowseMode,
  'songs' | 'recent' | 'mostPlayed' | 'playlists'
>;

export type SortMode =
  | 'name'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'composer'
  | 'genre'
  | 'year'
  | 'track'
  | 'disc'
  | 'bpm'
  | 'dateAdded'
  | `metadata:${string}`;

export type LibraryGroup = {
  id: string;
  title: string;
  subtitle: string;
  count: number;
  tracks: Track[];
  newestAddedAt: number;
  oldestAddedAt: number;
  metadata: Record<string, string>;
  artworkUri?: string;
};

export type Playlist = {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
  generatedByAi?: boolean;
};

export type LibraryListItem =
  | { kind: 'track'; track: Track }
  | { kind: 'group'; group: LibraryGroup }
  | { kind: 'playlist'; playlist: Playlist };
