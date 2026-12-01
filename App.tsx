import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { BlurTargetView } from 'expo-blur';
import { Directory, File, FileMode, Paths, type FileHandle } from 'expo-file-system';
import { StatusBar } from 'expo-status-bar';
import { Reader } from 'jsmediatags/dist/jsmediatags.min.js';
import BlobFileReader from 'jsmediatags/build2/BlobFileReader';
import MediaFileReader from 'jsmediatags/build2/MediaFileReader';
import Slider from '@react-native-community/slider';
import {
  Audio,
  AudioManager,
  AudioContext,
  PlaybackNotificationManager,
  useAudioTagContext,
  type AudioTagHandle,
  type BiquadFilterNode,
  type MediaElementAudioSourceNode,
} from 'react-native-audio-api';
import { VolumeManager } from 'react-native-volume-manager';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  AppState,
  ActivityIndicator,
  Alert,
  AccessibilityInfo,
  Animated,
  BackHandler,
  FlatList,
  Image,
  Keyboard,
  LayoutAnimation,
  Modal,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Platform,
  UIManager,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import EqualizerSheet, {
  EQUALIZER_BANDS,
  isEqualizerSettings,
  type EqualizerSettings,
} from './EqualizerSheet';
import GlassSurface from './GlassSurface';
import IPTVScreen from './IPTVScreen';
import Pressable from './src/TVFocusablePressable';
import {
  DEFAULT_SETTINGS as DEFAULT_IPTV_SETTINGS,
  parsePlayerSettings,
  SETTINGS_KEY as IPTV_SETTINGS_KEY,
  type PlayerSettings,
} from './src/storage';
import {
  MUSIC_AI_ENABLED_KEY,
  MUSIC_LIBRARY_KEY,
  MUSIC_PLAYLISTS_KEY,
  processPendingMusicAiTracks,
  withMusicStorageLock,
} from './musicAi';
import {
  registerMusicAiBackgroundTask,
  unregisterMusicAiBackgroundTask,
} from './musicAiBackground';
import { MUSIC_AI_ANALYSIS_VERSION, type MusicAiTag } from './musicAiTypes';
import { THEME_COLORS, type ThemeColors, type ThemeMode } from './theme';
import reviewHelpers from './reviewHelpers.cjs';
import {
  isWebTrackUri,
  loadWebAudio,
  loadWebArtwork,
  loadWebCustomArtwork,
  removeWebAudio,
  removeWebCustomArtwork,
  reconcileWebAudioLibrary,
  getWebStorageEstimate,
  saveWebAudio,
  saveWebArtwork,
  saveWebCustomArtwork,
  webTrackUri,
  webArtworkUri,
  webCustomArtworkUri,
} from './webAudioLibrary';

const LIBRARY_KEY = 'soundroom.library.v1';
const PLAYLISTS_KEY = 'soundroom.playlists.v1';
const EQUALIZER_KEY = 'soundroom.equalizer.v1';
const THEME_KEY = 'soundroom.theme.v1';
const PLAYBACK_SETTINGS_KEY = 'soundroom.playback-settings.v1';
const REPEAT_MODE_KEY = 'soundroom.repeat-mode.v1';
const SLEEP_TIMER_KEY = 'soundroom.sleep-timer.v1';
const PLAYER_THEME_KEY = 'soundroom.player-theme.v1';
const PLAYBACK_SESSION_KEY = 'soundroom.playback-session.v1';
const PLAYBACK_SPEED_KEY = 'soundroom.playback-speed.v1';
const AUDIO_ROUTE_KEY = 'soundroom.audio-route.v1';
const DROP_FOLDER_KEY = 'soundroom.drop-folder.v1';
const IGNORED_DROP_SOURCES_KEY = 'soundroom.ignored-drop-sources.v1';
const TRACK_METADATA_VERSION = 5;
const MUSIC_FOLDER = 'soundroom-audio';
const ARTWORK_FOLDER = 'soundroom-artwork';
const MAX_ARTWORK_BYTES = 12 * 1024 * 1024;
const ART_COLORS = ['#D6F36A', '#E39C76', '#A99AE8', '#7FC9B9', '#D98CA1'];
const PLAYER_THEMES = {
  lime: '#D6F36A',
  violet: '#A99AE8',
  sunset: '#E39C76',
  ocean: '#7FC9B9',
} as const;
const DEFAULT_EQUALIZER: EqualizerSettings = {
  enabled: true,
  bands: [0, 0, 0, 0, 0],
};

type MetadataBlobReader = new (blob: Blob) => unknown;

type Track = {
  id: string;
  fileName: string;
  title: string;
  artist: string;
  uri: string;
  sourceUri?: string;
  unavailable?: boolean;
  unavailableReason?: 'missing' | 'permission' | 'unsupported';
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
    Pick<Track, 'title' | 'artist' | 'album' | 'albumArtist' | 'composer' | 'genre' | 'year' | 'bpm' | 'trackNumber' | 'discNumber' | 'comments'>
  >;
  metadataLoaded?: boolean;
  aiTags?: MusicAiTag[];
  aiAnalyzedAt?: number;
  aiAnalysisVersion?: number;
  aiError?: string;
  addedAt: number;
};

type TrackMetadata = Pick<
  Track,
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'composer'
  | 'genre'
  | 'lyrics'
  | 'metadata'
  | 'metadataVersion'
  | 'metadataLoaded'
  | 'artworkUri'
>;

type ImportAudioAsset = {
  name: string;
  mimeType?: string;
  uri?: string;
  sourceUri?: string;
  file?: Blob;
};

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

const MAX_METADATA_RANGE_BYTES = 16 * 1024 * 1024;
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
const metadataReaders = new WeakMap<Blob, ExpoFileReader>();

function isAudioFileName(name: string) {
  const extension = name.split('.').pop()?.toLowerCase();
  return extension !== undefined && AUDIO_FILE_EXTENSIONS.has(extension);
}

function isAudioAsset(asset: ImportAudioAsset) {
  return asset.mimeType?.toLowerCase().startsWith('audio/') || isAudioFileName(asset.name);
}

function getTrackArtworkUri(track: Track) {
  return track.customArtworkUri ?? track.artworkUri;
}

function pickWebAudioFolder(): Promise<ImportAudioAsset[] | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');

    if (!('webkitdirectory' in input)) {
      reject(new Error('Folder selection is not supported by this browser.'));
      return;
    }

    const cleanup = () => {
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      input.remove();
    };
    const onChange = () => {
      const assets = Array.from(input.files ?? [])
        .map((file) => ({
          name: file.name,
          mimeType: file.type,
          sourceUri: file.webkitRelativePath ? `folder:${file.webkitRelativePath}` : undefined,
          file,
        }))
        .filter(isAudioAsset);
      cleanup();
      resolve(assets);
    };
    const onCancel = () => {
      cleanup();
      resolve(null);
    };

    input.addEventListener('change', onChange, { once: true });
    input.addEventListener('cancel', onCancel, { once: true });
    input.click();
  });
}

class ExpoFileReader extends MediaFileReader {
  private file: File | Blob;
  private handle: FileHandle | null = null;
  private readQueue: Promise<void> = Promise.resolve();
  private chunks: { offset: number; bytes: Uint8Array }[] = [];

  constructor(file: unknown) {
    super(file);
    if (!(file instanceof Blob)) {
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

type BrowseMode =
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
type CollectionMode = Exclude<BrowseMode, 'songs' | 'recent' | 'mostPlayed' | 'playlists'>;
type SortMode =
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

type LibraryGroup = {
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

type Playlist = {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
  generatedByAi?: boolean;
};

type LibraryListItem =
  | { kind: 'track'; track: Track }
  | { kind: 'group'; group: LibraryGroup }
  | { kind: 'playlist'; playlist: Playlist };

type DockIconName =
  | 'songs'
  | 'albums'
  | 'artists'
  | 'composers'
  | 'genres'
  | 'playlists'
  | 'files'
  | 'folder'
  | 'settings'
  | 'play'
  | 'pause';

const BROWSE_MODES: { id: BrowseMode; label: string; icon: DockIconName }[] = [
  { id: 'songs', label: 'Songs', icon: 'songs' },
  { id: 'recent', label: 'Recent', icon: 'genres' },
  { id: 'mostPlayed', label: 'Most Played', icon: 'genres' },
  { id: 'albums', label: 'Albums', icon: 'albums' },
  { id: 'artists', label: 'Artists', icon: 'artists' },
  { id: 'composers', label: 'Composers', icon: 'composers' },
  { id: 'genres', label: 'Genres', icon: 'genres' },
  { id: 'moods', label: 'Moods', icon: 'genres' },
  { id: 'themes', label: 'Themes', icon: 'genres' },
  { id: 'playlists', label: 'Playlists', icon: 'playlists' },
];
const BROWSE_MENU_MODES = BROWSE_MODES.filter((mode) => mode.id !== 'playlists');

function DockIcon({ name, color }: { name: DockIconName; color: string }) {
  const strokeStyle = { borderColor: color };
  const fillStyle = { backgroundColor: color };

  switch (name) {
    case 'songs':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.noteStem, dockIconStyles.noteStemBack, fillStyle]} />
          <View style={[dockIconStyles.noteStem, dockIconStyles.noteStemFront, fillStyle]} />
          <View style={[dockIconStyles.noteBeam, fillStyle]} />
          <View style={[dockIconStyles.noteHead, dockIconStyles.noteHeadBack, fillStyle]} />
          <View style={[dockIconStyles.noteHead, dockIconStyles.noteHeadFront, fillStyle]} />
        </View>
      );
    case 'albums':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.albumBack, strokeStyle]} />
          <View style={[dockIconStyles.albumCover, strokeStyle]}>
            <View style={[dockIconStyles.albumDisc, strokeStyle]}>
              <View style={[dockIconStyles.albumCenter, fillStyle]} />
            </View>
          </View>
        </View>
      );
    case 'artists':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.artistHead, fillStyle]} />
          <View style={[dockIconStyles.artistBody, fillStyle]} />
        </View>
      );
    case 'composers':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.composerPage, strokeStyle]}>
            <View style={[dockIconStyles.composerLine, fillStyle]} />
            <View style={[dockIconStyles.composerLine, dockIconStyles.composerLineShort, fillStyle]} />
          </View>
          <View style={[dockIconStyles.composerPencil, fillStyle]} />
        </View>
      );
    case 'genres':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.genreTag, strokeStyle]}>
            <View style={[dockIconStyles.genreHole, fillStyle]} />
          </View>
        </View>
      );
    case 'playlists':
      return (
        <View style={dockIconStyles.icon}>
          {[0, 1, 2].map((row) => (
            <View key={row} style={dockIconStyles.playlistRow}>
              <View style={[dockIconStyles.playlistBullet, fillStyle]} />
              <View
                style={[
                  dockIconStyles.playlistLine,
                  row === 1 && dockIconStyles.playlistLineShort,
                  fillStyle,
                ]}
              />
            </View>
          ))}
        </View>
      );
    case 'files':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.filePage, strokeStyle]}>
            <View style={[dockIconStyles.fileFold, strokeStyle]} />
            <View style={[dockIconStyles.fileLine, fillStyle]} />
          </View>
          <View style={[dockIconStyles.filePlusHorizontal, fillStyle]} />
          <View style={[dockIconStyles.filePlusVertical, fillStyle]} />
        </View>
      );
    case 'folder':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.folderTab, strokeStyle]} />
          <View style={[dockIconStyles.folderBody, strokeStyle]} />
        </View>
      );
    case 'settings':
      return <Text style={{ color, fontSize: 19, lineHeight: 21 }}>⚙</Text>;
    case 'play':
      return (
        <View style={dockIconStyles.icon}>
          <View style={[dockIconStyles.playTriangle, { borderLeftColor: color }]} />
        </View>
      );
    case 'pause':
      return (
        <View style={[dockIconStyles.icon, dockIconStyles.pauseIcon]}>
          <View style={[dockIconStyles.pauseBar, fillStyle]} />
          <View style={[dockIconStyles.pauseBar, fillStyle]} />
        </View>
      );
  }
}

const dockIconStyles = StyleSheet.create({
  icon: {
    width: 18,
    height: 18,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteStem: {
    position: 'absolute',
    width: 1.5,
    borderRadius: 1,
  },
  noteStemBack: {
    height: 8,
    left: 7,
    top: 3,
  },
  noteStemFront: {
    height: 10,
    right: 3,
    top: 1,
  },
  noteBeam: {
    position: 'absolute',
    height: 1.5,
    width: 8,
    right: 3,
    top: 1,
    transform: [{ rotate: '-12deg' }],
  },
  noteHead: {
    position: 'absolute',
    width: 6,
    height: 4,
    borderRadius: 4,
    bottom: 3,
    transform: [{ rotate: '-22deg' }],
  },
  noteHeadBack: {
    left: 2,
  },
  noteHeadFront: {
    left: 8,
  },
  albumBack: {
    position: 'absolute',
    width: 11,
    height: 12,
    left: 2,
    top: 2,
    borderWidth: 1.3,
    borderRadius: 2,
  },
  albumCover: {
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.3,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  albumDisc: {
    width: 7,
    height: 7,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 4,
  },
  albumCenter: {
    width: 2,
    height: 2,
    borderRadius: 1,
  },
  artistHead: {
    position: 'absolute',
    top: 1,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  artistBody: {
    position: 'absolute',
    bottom: 1,
    width: 14,
    height: 8,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  composerPage: {
    position: 'absolute',
    left: 2,
    top: 1,
    width: 11,
    height: 15,
    borderWidth: 1.3,
    borderRadius: 2,
    paddingTop: 5,
    paddingHorizontal: 2,
    gap: 2,
    backgroundColor: 'transparent',
  },
  composerLine: {
    height: 1,
    width: 5,
    borderRadius: 1,
  },
  composerLineShort: {
    width: 4,
  },
  composerPencil: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    width: 2.5,
    height: 9,
    borderRadius: 1,
    transform: [{ rotate: '38deg' }],
  },
  genreTag: {
    width: 13,
    height: 9,
    alignItems: 'flex-start',
    justifyContent: 'center',
    borderWidth: 1.4,
    borderRadius: 2,
    transform: [{ rotate: '-35deg' }],
  },
  genreHole: {
    width: 2.5,
    height: 2.5,
    borderRadius: 2,
    marginLeft: 2,
  },
  playlistRow: {
    height: 4,
    width: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  playlistBullet: {
    width: 2,
    height: 2,
    borderRadius: 1,
  },
  playlistLine: {
    height: 1.4,
    width: 10,
    borderRadius: 1,
  },
  playlistLineShort: {
    width: 7,
  },
  filePage: {
    position: 'absolute',
    left: 3,
    top: 1,
    width: 11,
    height: 15,
    borderWidth: 1.3,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  fileFold: {
    position: 'absolute',
    right: -1,
    top: -1,
    width: 4,
    height: 4,
    borderLeftWidth: 1.2,
    borderBottomWidth: 1.2,
  },
  fileLine: {
    position: 'absolute',
    left: 2,
    top: 7,
    width: 5,
    height: 1,
    borderRadius: 1,
  },
  filePlusHorizontal: {
    position: 'absolute',
    right: 0,
    bottom: 2,
    width: 7,
    height: 1.5,
    borderRadius: 1,
  },
  filePlusVertical: {
    position: 'absolute',
    right: 2.75,
    bottom: -0.75,
    width: 1.5,
    height: 7,
    borderRadius: 1,
  },
  folderTab: {
    position: 'absolute',
    left: 2,
    top: 3,
    width: 8,
    height: 4,
    borderWidth: 1.3,
    borderBottomWidth: 0,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  folderBody: {
    position: 'absolute',
    left: 1,
    top: 6,
    width: 16,
    height: 10,
    borderWidth: 1.3,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  playTriangle: {
    width: 0,
    height: 0,
    marginLeft: 2,
    borderTopWidth: 6,
    borderBottomWidth: 6,
    borderLeftWidth: 9,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  pauseIcon: {
    flexDirection: 'row',
    gap: 3,
  },
  pauseBar: {
    width: 2.5,
    height: 10,
    borderRadius: 1,
  },
});

const SORT_OPTIONS: { id: SortMode; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'artist', label: 'Artist' },
  { id: 'album', label: 'Album' },
  { id: 'albumArtist', label: 'Album artist' },
  { id: 'composer', label: 'Composer' },
  { id: 'genre', label: 'Genre' },
  { id: 'year', label: 'Year / date' },
  { id: 'track', label: 'Track' },
  { id: 'disc', label: 'Disc' },
  { id: 'bpm', label: 'BPM' },
  { id: 'dateAdded', label: 'Date added' },
];
const METADATA_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

function monotonicWallTime() {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function epochTime() {
  return Date.now();
}

function isTrack(value: unknown): value is Track {
  if (typeof value !== 'object' || value === null) return false;
  const track = value as Partial<Track>;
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
    (track.duration === undefined || typeof track.duration === 'number') &&
    (track.lyrics === undefined || typeof track.lyrics === 'string') &&
    (track.playCount === undefined || typeof track.playCount === 'number') &&
    (track.lastPlayedAt === undefined || typeof track.lastPlayedAt === 'number') &&
    (track.listeningSeconds === undefined || typeof track.listeningSeconds === 'number') &&
    (track.dailyListening === undefined ||
      (typeof track.dailyListening === 'object' &&
        track.dailyListening !== null &&
        Object.values(track.dailyListening).every((seconds) => typeof seconds === 'number'))) &&
    (track.completedCount === undefined || typeof track.completedCount === 'number') &&
    (track.skippedCount === undefined || typeof track.skippedCount === 'number') &&
    (track.firstPlayedAt === undefined || typeof track.firstPlayedAt === 'number') &&
    (track.metadata === undefined ||
      (typeof track.metadata === 'object' &&
        track.metadata !== null &&
        Object.values(track.metadata).every((item) => typeof item === 'string'))) &&
    (track.metadataVersion === undefined || typeof track.metadataVersion === 'number') &&
    (track.album === undefined || typeof track.album === 'string') &&
    (track.albumArtist === undefined || typeof track.albumArtist === 'string') &&
    (track.composer === undefined || typeof track.composer === 'string') &&
    (track.genre === undefined || typeof track.genre === 'string') &&
    (track.year === undefined || typeof track.year === 'string') &&
    (track.bpm === undefined || typeof track.bpm === 'number') &&
    (track.trackNumber === undefined || typeof track.trackNumber === 'number') &&
    (track.discNumber === undefined || typeof track.discNumber === 'number') &&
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
    (track.aiAnalysisVersion === undefined ||
      typeof track.aiAnalysisVersion === 'number') &&
    (track.aiError === undefined || typeof track.aiError === 'string') &&
    typeof track.addedAt === 'number'
  );
}

function isPlaylist(value: unknown): value is Playlist {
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

function trackDetails(fileName: string) {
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

async function readTrackMetadata(
  file: Blob,
  fallback: Pick<Track, 'title' | 'artist'>,
  trackId: string,
  makeWebObjectUrl: (blob: Blob) => string,
  cleanupFiles?: File[],
): Promise<TrackMetadata> {
  const parsed = await readAudioTags(file);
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
  metadata['File size'] = formatFileSize(file.size);
  if (file.type) metadata['MIME type'] = file.type;
  if (parsed.type) metadata['Tag format'] = parsed.type;
  if (parsed.version) metadata['Tag version'] = parsed.version;

  const knownAliases = new Set(
    TAG_FIELDS.flatMap(({ aliases }) => aliases.map((alias) => alias.toLowerCase())),
  );
  for (const [key, rawValue] of Object.entries(tags)) {
    if (key.toLowerCase() === 'picture' || knownAliases.has(key.toLowerCase())) continue;
    const value = tagText(rawValue);
    if (!value) continue;

    const tag = rawValue as { description?: unknown } | null;
    const description =
      typeof tag?.description === 'string' ? tag.description.trim() : undefined;
    const normalizedKey = key.replace(/^(©|_)/, '').replace(/[_-]+/g, ' ').trim();
    const label =
      TAG_ALIAS_LABELS.get(key.toLowerCase()) ??
      (description && description.length > 0
        ? description
        : normalizedKey || key);
    if (!(label in metadata)) metadata[label] = value;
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
    lyrics: metadata.Lyrics,
    artworkUri,
    metadata,
    metadataVersion: TRACK_METADATA_VERSION,
    metadataLoaded: true,
  };
}

async function saveTrackArtwork(
  trackId: string,
  artwork: AudioArtwork,
  makeWebObjectUrl: (blob: Blob) => string,
  cleanupFiles?: File[],
) {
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
    imageFile.create();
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

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fallbackTrackMetadata(
  file: Blob,
  fallback: Pick<Track, 'title' | 'artist'>,
): TrackMetadata {
  const metadata: Record<string, string> = {
    Title: fallback.title,
    Artist: fallback.artist,
    'File size': formatFileSize(file.size),
  };
  if (file.type) metadata['MIME type'] = file.type;
  return {
    ...fallback,
    metadata,
    metadataVersion: TRACK_METADATA_VERSION,
    metadataLoaded: true,
  };
}

function readAudioTags(file: Blob): Promise<ParsedAudioTags> {
  return new Promise((resolve, reject) => {
    const releaseReader = () => {
      const reader = metadataReaders.get(file);
      if (reader) {
        if (reader instanceof ExpoFileReader) reader.close();
        metadataReaders.delete(file);
      }
    };

    try {
      const FileReader: MetadataBlobReader =
        Platform.OS === 'web' ? BlobFileReader : ExpoFileReader;
      new Reader(file)
        .setFileReader(FileReader)
        .read({
          onSuccess: (result) => {
            try {
              releaseReader();
              resolve(result);
            } catch (error) {
              reject(error);
            }
          },
          onError: (error) => {
            try {
              releaseReader();
              reject(error);
            } catch (releaseError) {
              reject(releaseError);
            }
          },
        });
    } catch (error) {
      try {
        releaseReader();
        reject(error);
      } catch (releaseError) {
        reject(releaseError);
      }
    }
  });
}

function groupDetails(track: Track, mode: CollectionMode) {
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
  const albumArtist = track.albumArtist?.trim() || track.artist.trim() || 'Unknown artist';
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

function trackSortValue(track: Track, sortMode: SortMode) {
  if (sortMode.startsWith('metadata:')) {
    return track.metadata?.[sortMode.slice('metadata:'.length)] ?? '';
  }
  switch (sortMode) {
    case 'name':
      return track.title;
    case 'artist':
      return track.artist;
    case 'album':
      return track.album ?? '';
    case 'albumArtist':
      return track.albumArtist ?? '';
    case 'composer':
      return track.composer ?? '';
    case 'genre':
      return (
        track.aiTags?.find((tag) => tag.category === 'genre')?.label ??
        track.genre ??
        ''
      );
    case 'year':
      return track.metadata?.Date ?? '';
    case 'track':
      return track.metadata?.Track ?? '';
    case 'disc':
      return track.metadata?.Disc ?? '';
    case 'bpm':
      return track.metadata?.BPM ?? '';
    case 'dateAdded':
      return '';
    default:
      return track.metadata?.[sortMode] ?? '';
  }
}

function groupSortValue(
  group: LibraryGroup,
  sortMode: SortMode,
  browseMode: BrowseMode,
) {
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

function compareMetadataValues(first: string, second: string) {
  return METADATA_COLLATOR.compare(first, second);
}

function shuffleTracks(tracksToShuffle: Track[]) {
  const shuffled = [...tracksToShuffle];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
  }
  return shuffled;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function isPickerCancelled(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  return (
    error.code === 'ERR_CANCELED' ||
    error.code === 'ERR_DOCUMENT_PICKER_CANCELED' ||
    error.code === 'DOCUMENT_PICKER_CANCELED'
  );
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function AudioStatusBridge({
  trackId,
  onStatus,
}: {
  trackId: string;
  onStatus: (
    trackId: string,
    status: { currentTime: number; duration: number; playing: boolean },
  ) => void;
}) {
  const { currentTime, duration, playbackState } = useAudioTagContext();
  const playing = playbackState === 'playing' || playbackState === 'buffering';

  useEffect(() => {
    onStatus(trackId, { currentTime, duration, playing });
  }, [currentTime, duration, onStatus, playing, trackId]);

  return null;
}

function Artwork({
  seed,
  size,
  uri,
  styles,
}: {
  seed: string;
  size: number;
  uri?: string;
  styles: ReturnType<typeof createStyles>;
}) {
  const colorIndex = [...seed].reduce((sum, character) => sum + character.charCodeAt(0), 0);
  const color = ART_COLORS[colorIndex % ART_COLORS.length];
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = Boolean(uri && failedUri !== uri);

  return (
    <View
      style={[
        styles.artwork,
        { width: size, height: size, backgroundColor: color },
      ]}
      accessible={false}
    >
      {uri && showImage ? (
        <Image
          accessibilityIgnoresInvertColors
          onError={() => setFailedUri(uri)}
          resizeMode="cover"
          source={{ uri }}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <>
          <View style={[styles.artworkOrb, { width: size * 0.72, height: size * 0.72 }]} />
          <Text style={[styles.artworkNote, { fontSize: size * 0.48 }]}>♫</Text>
        </>
      )}
    </View>
  );
}

function ProgressBar({
  currentTime,
  duration,
  onSeek,
  compact = false,
  draggable = false,
  styles,
}: {
  currentTime: number;
  duration: number;
  onSeek: (position: number) => void;
  compact?: boolean;
  draggable?: boolean;
  styles: ReturnType<typeof createStyles>;
}) {
  const [width, setWidth] = useState(0);
  const progress = duration > 0 ? Math.min(currentTime / duration, 1) : 0;

  return (
    <View>
      {draggable ? (
        <Slider
          accessibilityLabel="Playback position"
          disabled={duration <= 0}
          maximumTrackTintColor={styles.progressTrack.backgroundColor as string}
          maximumValue={Math.max(duration, 1)}
          minimumTrackTintColor={styles.progressFill.backgroundColor as string}
          minimumValue={0}
          onSlidingComplete={onSeek}
          style={styles.seekSlider}
          value={Math.min(currentTime, duration)}
        />
      ) : (
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Playback position"
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onPress={(event) => {
            if (width > 0 && duration > 0) {
              onSeek((event.nativeEvent.locationX / width) * duration);
            }
          }}
          style={[styles.progressTrack, compact && styles.progressTrackCompact]}
        >
          <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
        </Pressable>
      )}
      {!compact && (
        <View style={styles.timeRow}>
          <Text style={styles.timeText}>{formatTime(currentTime)}</Text>
          <Text style={styles.timeText}>{formatTime(duration)}</Text>
        </View>
      )}
    </View>
  );
}

function QueueDragHandle({
  id,
  index,
  title,
  onMove,
  onDragStateChange,
  styles,
}: {
  id: string;
  index: number;
  title: string;
  onMove: (trackId: string, targetIndex: number) => void;
  onDragStateChange: (trackId: string | null) => void;
  styles: ReturnType<typeof createStyles>;
}) {
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => onDragStateChange(id),
        onPanResponderRelease: (_, gesture) => {
          onMove(id, Math.max(0, index + Math.round(gesture.dy / 65)));
          onDragStateChange(null);
        },
        onPanResponderTerminate: () => onDragStateChange(null),
        onPanResponderTerminationRequest: () => false,
      }),
    [id, index, onDragStateChange, onMove],
  );

  return (
    <View
      {...panResponder.panHandlers}
      accessibilityRole="button"
      accessibilityLabel={`Drag ${title} to reorder`}
      accessibilityHint="Touch and hold, then drag up or down to change the queue order."
      onAccessibilityAction={(event) => {
        const direction = event.nativeEvent.actionName === 'decrement' ? -1 : 1;
        onMove(id, index + direction);
      }}
      accessibilityActions={[
        { name: 'decrement', label: 'Move up' },
        { name: 'increment', label: 'Move down' },
      ]}
      style={styles.queueDragHandle}
    >
      <Text style={styles.queueDragGlyph}>⠿</Text>
    </View>
  );
}

function MusicPlayer() {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const isAndroidTv = Platform.OS === 'android' && Platform.isTV;
  const playerArtworkSize = Math.min(screenWidth - 60, 340);
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [themeReady, setThemeReady] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiSettingsReady, setAiSettingsReady] = useState(false);
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
  const [isAiReanalyzingAll, setIsAiReanalyzingAll] = useState(false);
  const isLightTheme = theme === 'light';
  const COLORS = THEME_COLORS[theme];
  const styles = useMemo(
    () => createStyles(COLORS, isLightTheme),
    [COLORS, isLightTheme],
  );
  const [audioContext] = useState<AudioContext | null>(() =>
    Platform.OS === 'web' ? null : new AudioContext({ latencyHint: 'playback' }),
  );
  const audioRef = useRef<AudioTagHandle>(null);
  const audioRefA = useRef<AudioTagHandle>(null);
  const audioRefB = useRef<AudioTagHandle>(null);
  const [activeAudioSlot, setActiveAudioSlot] = useState<'a' | 'b'>('a');
  const [incomingTrack, setIncomingTrack] = useState<Track | null>(null);
  const interruptedPlaybackRef = useRef(false);
  const currentTrackIdRef = useRef<string | null>(null);
  const volumeChangeVersion = useRef(0);
  const aiAnalysisEffectRunRef = useRef(0);
  const seekHoldIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const seekHoldActiveRef = useRef(false);
  const seekHoldPositionRef = useRef(0);
  const libraryBlurTarget = useRef<ComponentRef<typeof View> | null>(null);
  const equalizerSource = useRef<MediaElementAudioSourceNode | null>(null);
  const equalizerFilters = useRef<BiquadFilterNode[]>([]);
  const incomingEqualizerSource = useRef<MediaElementAudioSourceNode | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const playlistsRef = useRef<Playlist[]>([]);
  const [playlistsReady, setPlaylistsReady] = useState(false);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [playbackQueue, setPlaybackQueue] = useState<Track[]>([]);
  const playbackQueueRef = useRef<Track[]>([]);
  const restoredPositionRef = useRef<number | null>(null);
  const [playerVolume, setPlayerVolume] = useState(1);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [trackOptionsTrack, setTrackOptionsTrack] = useState<Track | null>(null);
  const [detailsTrack, setDetailsTrack] = useState<Track | null>(null);
  const [playlistTrack, setPlaylistTrack] = useState<Track | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [playlistEditorId, setPlaylistEditorId] = useState<string | null>(null);
  const [playlistEditorTrackId, setPlaylistEditorTrackId] = useState<string | null>(null);
  const [playlistName, setPlaylistName] = useState('');
  const [playlistFormError, setPlaylistFormError] = useState('');
  const [playback, setPlayback] = useState({ currentTime: 0, duration: 0, playing: false });
  const [analyticsRange, setAnalyticsRange] = useState<'all' | 'month' | 'week'>('all');
  const [search, setSearch] = useState('');
  const [advancedFilter, setAdvancedFilter] = useState<
    'all' | 'lyrics' | 'favorites' | 'unplayed' | 'ai' | 'unavailable'
  >('all');
  const [browseMode, setBrowseMode] = useState<BrowseMode>('songs');
  const [isBrowseMenuOpen, setIsBrowseMenuOpen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('name');
  const [sortDirection, setSortDirection] = useState<'ascending' | 'descending'>(
    'ascending',
  );
  const [selectedGroup, setSelectedGroup] = useState<LibraryGroup | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [dropFolderUri, setDropFolderUri] = useState<string | null>(null);
  const [dropFolderReady, setDropFolderReady] = useState(false);
  const [ignoredDropSources, setIgnoredDropSources] = useState<string[]>([]);
  const [isScanningDropFolder, setIsScanningDropFolder] = useState(false);
  const [dropFolderScanProgress, setDropFolderScanProgress] = useState<{
    phase: 'scanning' | 'importing';
    found: number;
    processed: number;
  } | null>(null);
  const [dropFolderScanRequest, setDropFolderScanRequest] = useState(0);
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isIptvTab, setIsIptvTab] = useState(isAndroidTv);
  const [hasVisitedIptvTab, setHasVisitedIptvTab] = useState(isAndroidTv);
  const [iptvSettings, setIptvSettings] =
    useState<PlayerSettings>(DEFAULT_IPTV_SETTINGS);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isAddingQueueTracks, setIsAddingQueueTracks] = useState(false);
  const [draggingQueueTrackId, setDraggingQueueTrackId] = useState<string | null>(null);
  const [isEqualizerOpen, setIsEqualizerOpen] = useState(false);
  const [isPlaylistEditorOpen, setIsPlaylistEditorOpen] = useState(false);
  const [isMetadataEditorOpen, setIsMetadataEditorOpen] = useState(false);
  const [duplicateReviewGroups, setDuplicateReviewGroups] = useState<Track[][]>([]);
  const [metadataEditorTrack, setMetadataEditorTrack] = useState<Track | null>(null);
  const [metadataEditorFields, setMetadataEditorFields] = useState({
    title: '',
    artist: '',
    album: '',
    albumArtist: '',
    composer: '',
    genre: '',
    year: '',
    bpm: '',
    trackNumber: '',
    discNumber: '',
    comments: '',
  });
  const [equalizerSettings, setEqualizerSettings] =
    useState<EqualizerSettings>(DEFAULT_EQUALIZER);
  const [equalizerLoaded, setEqualizerLoaded] = useState(false);
  const [isShuffling, setIsShuffling] = useState(false);
  const [isRepeating, setIsRepeating] = useState(false);
  const [isRepeatAll, setIsRepeatAll] = useState(false);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState(0);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepTimerRemainingMinutes, setSleepTimerRemainingMinutes] = useState(0);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  const [gaplessPlayback, setGaplessPlayback] = useState(true);
  const [crossfadeSeconds, setCrossfadeSeconds] = useState(0);
  const [playerTheme, setPlayerTheme] = useState<'lime' | 'violet' | 'sunset' | 'ocean'>('lime');
  const [audioRouteName, setAudioRouteName] = useState('System default');
  const [audioRoutePreference, setAudioRoutePreference] =
    useState<'systemDefault' | 'speaker' | 'earpiece'>('systemDefault');
  const [notice, setNotice] = useState('');
  const updateIptvSettings = useCallback((next: PlayerSettings) => {
    setIptvSettings(next);
    void AsyncStorage.setItem(IPTV_SETTINGS_KEY, JSON.stringify(next)).catch(
      (error: unknown) =>
        setNotice(`Could not save IPTV settings: ${errorMessage(error)}`),
    );
  }, []);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(IPTV_SETTINGS_KEY)
      .then((stored) => {
        if (!active) return;
        const restored = parsePlayerSettings(stored);
        setIptvSettings(restored);
      })
      .catch((error: unknown) => {
        if (active) {
          setNotice(`Could not load IPTV settings: ${errorMessage(error)}`);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const tracksRef = useRef<Track[]>([]);
  const [queueRowOffsets, setQueueRowOffsets] = useState(
    () => new Map<string, Animated.Value>(),
  );
  const handledDropFolderScanRequest = useRef(0);
  const notificationPermissionRequested = useRef(false);
  const lastRecordedPlayTrackRef = useRef<string | null>(null);
  const listeningTrackRef = useRef<string | null>(null);
  const lastListeningPositionRef = useRef(0);
  const lastListeningWallTimeRef = useRef(0);
  const pendingListeningSecondsRef = useRef(new Map<string, number>());
  const crossfadeTriggeredRef = useRef(false);
  const crossfadeIncomingRef = useRef(false);
  const crossfadeIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const webObjectUrls = useRef(new Set<string>());
  const notificationActions = useRef({
    play: () => {},
    pause: () => {},
    next: () => {},
    previous: () => {},
    seek: (_seconds: number) => {},
    stop: () => {},
  });

  useEffect(() => {
    if (Platform.OS === 'android') {
      UIManager.setLayoutAnimationEnabledExperimental?.(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => {
        if (active) setReduceMotion(enabled);
      },
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    void AsyncStorage.setItem(AUDIO_ROUTE_KEY, audioRoutePreference).catch(
      (error: unknown) => setNotice(`Could not save audio route preference: ${errorMessage(error)}`),
    );
    void AudioManager.setCommunicationDevice(audioRoutePreference)
      .then(() => {
        setNotice(
          audioRoutePreference === 'speaker'
            ? 'Audio output preference set to speaker.'
            : audioRoutePreference === 'earpiece'
              ? 'Audio output preference set to earpiece.'
              : 'Audio output preference set to system default.',
        );
      })
      .catch((error: unknown) => {
        setNotice(`Could not change audio route: ${errorMessage(error)}`);
      });
  }, [audioRoutePreference]);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  useEffect(
    () => () => {
      if (pendingListeningSecondsRef.current.size === 0) return;
      const pendingEntries = [...pendingListeningSecondsRef.current.entries()];
      pendingListeningSecondsRef.current.clear();
      void withMusicStorageLock(async () => {
        const saved = await AsyncStorage.getItem(MUSIC_LIBRARY_KEY);
        const parsed: unknown = saved ? JSON.parse(saved) : [];
        if (!Array.isArray(parsed) || !parsed.every(isTrack)) return;
        await AsyncStorage.setItem(
          MUSIC_LIBRARY_KEY,
          JSON.stringify(parsed.map((track) =>
            {
              const pending = pendingEntries.find(([trackId]) => trackId === track.id)?.[1] ?? 0;
              const seconds = Math.floor(pending);
              return seconds > 0
                ? { ...track, listeningSeconds: (track.listeningSeconds ?? 0) + seconds }
                : track;
            },
          )),
        );
      }).catch(() => undefined);
    },
    [],
  );

  useEffect(() => {
    playbackQueueRef.current = playbackQueue;
  }, [playbackQueue]);

  useEffect(() => {
    audioRef.current =
      activeAudioSlot === 'a' ? audioRefA.current : audioRefB.current;
  }, [activeAudioSlot, currentTrack?.id, incomingTrack?.id]);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    if (!gaplessPlayback && crossfadeSeconds === 0) {
      timeout = setTimeout(() => setIncomingTrack(null), 0);
    } else if (isRepeating || isRepeatAll || !currentTrack) {
      timeout = setTimeout(() => setIncomingTrack(null), 0);
    } else {
      const currentIndex = playbackQueueRef.current.findIndex(
        (track) => track.id === currentTrack.id,
      );
      const nextTrack =
        currentIndex >= 0
          ? playbackQueueRef.current[currentIndex + 1]
          : undefined;
      timeout = setTimeout(
        () => setIncomingTrack(
          nextTrack?.unavailable !== true ? nextTrack ?? null : null,
        ),
        0,
      );
    }
    return () => {
      if (timeout !== null) clearTimeout(timeout);
    };
  }, [crossfadeSeconds, currentTrack, gaplessPlayback, isRepeatAll, isRepeating, playbackQueue]);

  useEffect(() => {
    if (isLoading) return;
    const timeout = setTimeout(() => {
      void AsyncStorage.setItem(
        PLAYBACK_SESSION_KEY,
        JSON.stringify({
          queueTrackIds: playbackQueueRef.current.map((track) => track.id),
          currentTrackId: currentTrack?.id ?? null,
          shuffle: isShuffling,
          repeat: isRepeating,
          repeatAll: isRepeatAll,
          position: playback.currentTime,
        }),
      ).catch((error: unknown) => {
        setNotice(`Could not save playback session: ${errorMessage(error)}`);
      });
    }, 500);
    return () => clearTimeout(timeout);
  }, [isLoading, currentTrack?.id, isRepeatAll, isShuffling, isRepeating, playback.currentTime, playbackQueue]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isSleepTimerOpen) {
        setIsSleepTimerOpen(false);
        return true;
      }
      if (duplicateReviewGroups.length > 0) {
        setDuplicateReviewGroups([]);
        return true;
      }
      if (isMetadataEditorOpen) {
        setIsMetadataEditorOpen(false);
        return true;
      }
      if (trackOptionsTrack) {
        setTrackOptionsTrack(null);
        return true;
      }
      if (detailsTrack) {
        setDetailsTrack(null);
        return true;
      }
      if (playlistTrack) {
        setPlaylistTrack(null);
        return true;
      }
      if (isPlaylistEditorOpen) {
        setIsPlaylistEditorOpen(false);
        return true;
      }
      if (isEqualizerOpen) {
        setIsEqualizerOpen(false);
        return true;
      }
      if (isQueueOpen) {
        setIsQueueOpen(false);
        setIsAddingQueueTracks(false);
        return true;
      }
      if (isPlayerOpen) {
        setIsPlayerOpen(false);
        return true;
      }
      if (isBrowseMenuOpen) {
        setIsBrowseMenuOpen(false);
        return true;
      }
      if (isSettingsOpen) {
        setIsSettingsOpen(false);
        return true;
      }
      if (selectedGroup || selectedPlaylistId !== null) {
        setSelectedGroup(null);
        setSelectedPlaylistId(null);
        return true;
      }
      if (browseMode !== 'songs') {
        setBrowseMode('songs');
        return true;
      }
      return false;
    });

    return () => subscription.remove();
  }, [
    browseMode,
    duplicateReviewGroups,
    detailsTrack,
    isMetadataEditorOpen,
    isSleepTimerOpen,
    isEqualizerOpen,
    isBrowseMenuOpen,
    isPlayerOpen,
    isPlaylistEditorOpen,
    isQueueOpen,
    isSettingsOpen,
    playlistTrack,
    selectedGroup,
    selectedPlaylistId,
    trackOptionsTrack,
  ]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    void AsyncStorage.getItem(AUDIO_ROUTE_KEY)
      .then((saved) => {
        if (saved === 'speaker' || saved === 'earpiece' || saved === 'systemDefault') {
          setAudioRoutePreference(saved);
        }
      })
      .catch((error: unknown) => {
        setNotice(`Could not restore audio route preference: ${errorMessage(error)}`);
      });
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    const requestVersion = volumeChangeVersion.current;
    const subscription = VolumeManager.addVolumeListener(({ volume, type }) => {
      if (Platform.OS === 'android' && type !== undefined && type !== 'music') return;
      volumeChangeVersion.current += 1;
      setPlayerVolume(volume);
    });

    void VolumeManager.getVolume()
      .then(({ volume }) => {
        if (active && volumeChangeVersion.current === requestVersion) {
          setPlayerVolume(volume);
        }
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not read system media volume: ${errorMessage(error)}`);
      });

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const makeWebObjectUrl = useCallback((blob: Blob) => {
    const uri = URL.createObjectURL(blob);
    webObjectUrls.current.add(uri);
    return uri;
  }, []);

  const revokeWebObjectUrl = (uri: string) => {
    if (!webObjectUrls.current.delete(uri)) return;
    URL.revokeObjectURL(uri);
  };

  const saveLibrary = useCallback(
    (library: Track[]) =>
      AsyncStorage.setItem(
        LIBRARY_KEY,
        JSON.stringify(
          library.map((track) =>
            Platform.OS === 'web'
              ? {
                  ...track,
                  uri: track.uri.startsWith('blob:') ? webTrackUri(track.id) : track.uri,
                  artworkUri: track.artworkUri?.startsWith('blob:')
                    ? webArtworkUri(track.id)
                    : track.artworkUri,
                  customArtworkUri: track.customArtworkUri?.startsWith('blob:')
                    ? webCustomArtworkUri(track.id)
                    : track.customArtworkUri,
                }
              : track,
          ),
        ),
      ),
    [],
  );

  const updateLibrary = useCallback(
    (update: (currentTracks: Track[]) => Track[]) => {
      const persist = withMusicStorageLock(async () => {
          const currentTracks = tracksRef.current;
          const updatedTracks = update(currentTracks);
          if (updatedTracks === currentTracks) return currentTracks;
          await saveLibrary(updatedTracks);
          tracksRef.current = updatedTracks;
          setTracks(updatedTracks);
          return updatedTracks;
        });
      return persist;
    },
    [saveLibrary],
  );

  const flushPendingListeningSeconds = useCallback(() => {
    if (pendingListeningSecondsRef.current.size === 0) return;
    const pendingEntries = [...pendingListeningSecondsRef.current.entries()]
      .map(([trackId, seconds]) => [trackId, Math.floor(seconds)] as const)
      .filter(([, seconds]) => seconds > 0);
    if (pendingEntries.length === 0) return;
    pendingListeningSecondsRef.current.clear();
    void updateLibrary((currentTracks) =>
      currentTracks.map((track) => {
        const pending = pendingEntries.find(([trackId]) => trackId === track.id)?.[1] ?? 0;
        if (pending <= 0) return track;
        const date = new Date();
        const day = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
        const dailyListening = {
          ...(track.dailyListening ?? {}),
          [day]: ((track.dailyListening ?? {})[day] ?? 0) + pending,
        };
        return {
          ...track,
          listeningSeconds: (track.listeningSeconds ?? 0) + pending,
          dailyListening,
        };
      }),
    ).catch((error: unknown) => {
      setNotice(`Could not save listening statistics: ${errorMessage(error)}`);
    });
  }, [setNotice, updateLibrary]);

  const persistImportedTrack = useCallback(
    (track: Track) =>
      updateLibrary((currentTracks) =>
        currentTracks.some((existingTrack) => existingTrack.id === track.id)
          ? currentTracks.map((existingTrack) =>
              existingTrack.id === track.id ? track : existingTrack,
            )
          : [...currentTracks, track],
      ),
    [updateLibrary],
  );

  const savePlaylists = useCallback(
    (nextPlaylists: Playlist[]) =>
      AsyncStorage.setItem(PLAYLISTS_KEY, JSON.stringify(nextPlaylists)),
    [],
  );

  const updatePlaylists = useCallback(
    (update: (currentPlaylists: Playlist[]) => Playlist[]) => {
      const save = withMusicStorageLock(async () => {
          const updatedPlaylists = update(playlistsRef.current);
          if (updatedPlaylists === playlistsRef.current) return;
          await savePlaylists(updatedPlaylists);
          playlistsRef.current = updatedPlaylists;
          setPlaylists(updatedPlaylists);
        });
      return save;
    },
    [savePlaylists],
  );

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_KEY)
      .then((saved) => {
        if (saved === 'light' || saved === 'dark') {
          if (active) setTheme(saved);
        }
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not load appearance setting: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (active) setThemeReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(MUSIC_AI_ENABLED_KEY)
      .then((saved) => {
        if (active) setAiEnabled(saved === 'true');
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not load AI feature setting: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (active) setAiSettingsReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      AsyncStorage.getItem(DROP_FOLDER_KEY),
      AsyncStorage.getItem(IGNORED_DROP_SOURCES_KEY),
    ])
      .then(([savedUri, savedIgnoredSources]) => {
        if (active && savedUri) setDropFolderUri(savedUri);
        if (savedIgnoredSources) {
          const parsed: unknown = JSON.parse(savedIgnoredSources);
          if (!Array.isArray(parsed) || !parsed.every((source) => typeof source === 'string')) {
            throw new Error('The saved ignored music files could not be read.');
          }
          if (active) setIgnoredDropSources(parsed);
        }
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not load music drop folder settings: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (active) setDropFolderReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!themeReady) return;
    void AsyncStorage.setItem(THEME_KEY, theme).catch((error: unknown) => {
      setNotice(`Could not save appearance setting: ${errorMessage(error)}`);
    });
  }, [theme, themeReady]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      AsyncStorage.getItem(PLAYBACK_SETTINGS_KEY),
      AsyncStorage.getItem(PLAYER_THEME_KEY),
      AsyncStorage.getItem(PLAYBACK_SPEED_KEY),
    ])
      .then(([savedSettings, savedTheme, savedSpeed]) => {
        if (!active) return;
        if (savedSettings) {
          const parsed: unknown = JSON.parse(savedSettings);
          if (typeof parsed === 'object' && parsed !== null) {
            const settings = parsed as Record<string, unknown>;
            if (typeof settings.gaplessPlayback === 'boolean') setGaplessPlayback(settings.gaplessPlayback);
            if (typeof settings.crossfadeSeconds === 'number') {
              setCrossfadeSeconds([0, 3, 6, 9].includes(settings.crossfadeSeconds)
                ? settings.crossfadeSeconds
                : 0);
            }
          }
        }
        if (savedTheme === 'lime' || savedTheme === 'violet' || savedTheme === 'sunset' || savedTheme === 'ocean') {
          setPlayerTheme(savedTheme);
        }
        if (savedSpeed) {
          const parsed = Number(savedSpeed);
          if ([0.75, 1, 1.25, 1.5, 2].includes(parsed)) setPlaybackSpeed(parsed);
        }
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not load playback preferences: ${errorMessage(error)}`);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void AudioManager.getDevicesInfo()
      .then((devices) => {
        const outputs = devices.currentOutputs;
        const names = outputs
          .map((device) => device.name)
          .filter((name): name is string => typeof name === 'string' && name.length > 0);
        if (names.length > 0) setAudioRouteName(names.join(', '));
      })
      .catch(() => {
        setAudioRouteName('System default');
      });
  }, []);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    AudioManager.observeAudioInterruptions(true);
    const refreshRoute = () => {
      void AudioManager.getDevicesInfo()
        .then((devices) => {
          const names = devices.currentOutputs
            .map((device) => device.name)
            .filter((name): name is string => typeof name === 'string' && name.length > 0);
          setAudioRouteName(names.length > 0 ? names.join(', ') : 'System default');
        })
        .catch(() => {
          setAudioRouteName('System default');
        });
    };
    const routeSubscription = AudioManager.addSystemEventListener('routeChange', refreshRoute);
    const interruptionSubscription = AudioManager.addSystemEventListener(
      'interruption',
      (event) => {
        if (event.type === 'began') {
          interruptedPlaybackRef.current = playback.playing;
          if (playback.playing) audioRef.current?.pause();
          setNotice('Playback paused for an audio interruption.');
        } else if (event.type === 'ended' && event.shouldResume && interruptedPlaybackRef.current) {
          interruptedPlaybackRef.current = false;
          audioRef.current?.play();
        }
      },
    );
    return () => {
      routeSubscription.remove();
      interruptionSubscription.remove();
      AudioManager.observeAudioInterruptions(false);
    };
  }, [playback.playing]);

  useEffect(() => {
    void AsyncStorage.setItem(
      PLAYBACK_SETTINGS_KEY,
      JSON.stringify({ gaplessPlayback, crossfadeSeconds }),
    ).catch((error: unknown) => {
      setNotice(`Could not save playback preferences: ${errorMessage(error)}`);
    });
  }, [crossfadeSeconds, gaplessPlayback]);

  useEffect(() => {
    void AsyncStorage.setItem(PLAYER_THEME_KEY, playerTheme).catch((error: unknown) => {
      setNotice(`Could not save player theme: ${errorMessage(error)}`);
    });
  }, [playerTheme]);

  useEffect(() => {
    void AsyncStorage.setItem(PLAYBACK_SPEED_KEY, String(playbackSpeed)).catch(
      (error: unknown) => setNotice(`Could not save playback speed: ${errorMessage(error)}`),
    );
  }, [playbackSpeed]);

  useEffect(() => {
    void AsyncStorage.getItem(REPEAT_MODE_KEY)
      .then((saved) => {
        if (saved === 'one') setIsRepeating(true);
        if (saved === 'all') setIsRepeatAll(true);
        if (saved === 'true') setIsRepeating(true);
        if (saved === 'false') {
          setIsRepeating(false);
          setIsRepeatAll(false);
        }
      })
      .catch((error: unknown) => {
        setNotice(`Could not load repeat preference: ${errorMessage(error)}`);
      });
  }, []);

  useEffect(() => {
    const repeatMode = isRepeating ? 'one' : isRepeatAll ? 'all' : 'off';
    void AsyncStorage.setItem(REPEAT_MODE_KEY, repeatMode).catch(
      (error: unknown) => setNotice(`Could not save repeat preference: ${errorMessage(error)}`),
    );
  }, [isRepeatAll, isRepeating]);

  useEffect(() => {
    void AsyncStorage.getItem(SLEEP_TIMER_KEY)
      .then((saved) => {
        if (!saved) return;
        const parsed: unknown = JSON.parse(saved);
        if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return;
        if (parsed <= Date.now()) {
          void AsyncStorage.removeItem(SLEEP_TIMER_KEY).catch(() => undefined);
          return;
        }
        setSleepTimerEndsAt(parsed);
      })
      .catch((error: unknown) => {
        setNotice(`Could not restore sleep timer: ${errorMessage(error)}`);
      });
  }, []);

  useEffect(() => {
    if (sleepTimerEndsAt === null) return;
    void AsyncStorage.setItem(SLEEP_TIMER_KEY, JSON.stringify(sleepTimerEndsAt)).catch(
      (error: unknown) => setNotice(`Could not save sleep timer: ${errorMessage(error)}`),
    );
    const remainingTimer = setInterval(() => {
      const remainingMs = sleepTimerEndsAt - Date.now();
      setSleepTimerRemainingMinutes(
        remainingMs <= 0 ? 0 : Math.ceil(remainingMs / 60_000),
      );
      if (remainingMs <= 0) clearInterval(remainingTimer);
    }, 1_000);
    const timeout = setTimeout(() => {
      audioRef.current?.pause();
      setPlayback((status) => ({ ...status, playing: false }));
      setSleepTimerEndsAt(null);
      setSleepTimerMinutes(0);
      setSleepTimerRemainingMinutes(0);
      void AsyncStorage.removeItem(SLEEP_TIMER_KEY).catch(() => undefined);
      void PlaybackNotificationManager.hide().catch(() => undefined);
      setNotice('Sleep timer stopped playback.');
    }, Math.max(0, sleepTimerEndsAt - Date.now()));
    return () => {
      clearInterval(remainingTimer);
      clearTimeout(timeout);
    };
  }, [sleepTimerEndsAt]);

  useEffect(() => {
    let active = true;
    const load = withMusicStorageLock(async () => {
      const saved = await AsyncStorage.getItem(PLAYLISTS_KEY);
      if (!saved) return;
      const parsed: unknown = JSON.parse(saved);
      if (!Array.isArray(parsed)) {
        throw new Error('Your saved playlists could not be read.');
      }
      if (active) {
        const loadedPlaylists = parsed.filter(isPlaylist);
        playlistsRef.current = loadedPlaylists;
        setPlaylists(loadedPlaylists);
      }
    });
    void load
      .catch((error: unknown) => {
        if (active) setNotice(`Could not load playlists: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (active) setPlaylistsReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      webObjectUrls.current.forEach((uri) => URL.revokeObjectURL(uri));
      webObjectUrls.current.clear();
    },
    [],
  );

  const visibleTracks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    let playableTracks =
      advancedFilter === 'unavailable'
        ? tracks.filter((track) => track.unavailable === true)
        : tracks.filter((track) => track.unavailable !== true);
    if (advancedFilter === 'lyrics') {
      playableTracks = playableTracks.filter(
        (track) => Boolean(track.lyrics || track.metadata?.Lyrics),
      );
    }
    if (advancedFilter === 'favorites') playableTracks = playableTracks.filter((track) => (track.playCount ?? 0) >= 3);
    if (advancedFilter === 'unplayed') playableTracks = playableTracks.filter((track) => (track.playCount ?? 0) === 0);
    if (advancedFilter === 'ai') playableTracks = playableTracks.filter((track) => (track.aiTags?.length ?? 0) > 0);
    if (!query) return playableTracks;
    return playableTracks.filter(
      (track) =>
        track.title.toLocaleLowerCase().includes(query) ||
        track.artist.toLocaleLowerCase().includes(query) ||
        track.album?.toLocaleLowerCase().includes(query) ||
        track.albumArtist?.toLocaleLowerCase().includes(query) ||
        track.composer?.toLocaleLowerCase().includes(query) ||
        track.genre?.toLocaleLowerCase().includes(query) ||
        track.aiTags?.some(({ category, label }) =>
          `${category} ${label}`.toLocaleLowerCase().includes(query),
        ) ||
        track.fileName.toLocaleLowerCase().includes(query) ||
        Object.entries(track.metadata ?? {}).some(([field, value]) =>
          `${field} ${value}`.toLocaleLowerCase().includes(query),
        ),
    );
  }, [advancedFilter, search, tracks]);

  const tracksById = useMemo(
    () => new Map(tracks.map((track) => [track.id, track])),
    [tracks],
  );

  const unsortedGroups = useMemo(() => {
    if (browseMode === 'songs' || browseMode === 'recent' || browseMode === 'mostPlayed' || browseMode === 'playlists') return [];

    const groups = new Map<string, LibraryGroup>();
    for (const track of visibleTracks) {
      const details = groupDetails(track, browseMode);
      if (!details) continue;
      const existing = groups.get(details.id);
      if (existing) {
        existing.count += 1;
        existing.tracks.push(track);
        existing.newestAddedAt = Math.max(existing.newestAddedAt, track.addedAt);
        existing.oldestAddedAt = Math.min(existing.oldestAddedAt, track.addedAt);
        if (!existing.artworkUri) existing.artworkUri = getTrackArtworkUri(track);
      } else {
        groups.set(details.id, {
          ...details,
          count: 1,
          tracks: [track],
          newestAddedAt: track.addedAt,
          oldestAddedAt: track.addedAt,
          metadata: track.metadata ?? {},
          artworkUri: getTrackArtworkUri(track),
        });
      }
    }

    return [...groups.values()];
  }, [browseMode, visibleTracks]);

  const groupedLibrary = useMemo(
    () =>
      unsortedGroups
        .map((group) => ({
          group,
          sortValue: groupSortValue(group, sortMode, browseMode),
        }))
        .sort((first, second) => {
          const comparison =
            sortMode === 'dateAdded'
              ? first.group.newestAddedAt - second.group.newestAddedAt
              : compareMetadataValues(first.sortValue, second.sortValue);
          return comparison * (sortDirection === 'ascending' ? 1 : -1);
        })
        .map(({ group }) => group),
    [browseMode, sortDirection, sortMode, unsortedGroups],
  );

  const listingGroups =
    browseMode !== 'songs' &&
    browseMode !== 'recent' &&
    browseMode !== 'mostPlayed' &&
    browseMode !== 'playlists' &&
    selectedGroup === null;
  const tracksForList = useMemo(
    () => {
      if (browseMode === 'recent') {
        return [...visibleTracks].sort(
          (first, second) => (second.lastPlayedAt ?? 0) - (first.lastPlayedAt ?? 0),
        ).filter((track) => (track.lastPlayedAt ?? 0) > 0);
      }
      if (browseMode === 'mostPlayed') {
        return [...visibleTracks].sort(
          (first, second) =>
            (second.playCount ?? 0) - (first.playCount ?? 0) ||
            (second.lastPlayedAt ?? 0) - (first.lastPlayedAt ?? 0),
        ).filter((track) => (track.playCount ?? 0) > 0);
      }
      if (selectedPlaylistId !== null) {
        const playlist = playlists.find((item) => item.id === selectedPlaylistId);
        if (!playlist) return [];
        const playlistTrackIds = new Set(playlist.trackIds);
        return visibleTracks.filter((track) => playlistTrackIds.has(track.id));
      }
      if (selectedGroup && browseMode !== 'songs' && browseMode !== 'playlists') {
        const collectionMode: CollectionMode = browseMode;
        return visibleTracks.filter(
          (track) => groupDetails(track, collectionMode)?.id === selectedGroup.id,
        );
      }
      return visibleTracks;
    },
    [browseMode, playlists, selectedGroup, selectedPlaylistId, visibleTracks],
  );
  const sortedTracks = useMemo(() => {
    if (browseMode === 'recent') {
      return [...tracksForList].sort(
        (first, second) => (second.lastPlayedAt ?? 0) - (first.lastPlayedAt ?? 0),
      );
    }
    if (browseMode === 'mostPlayed') {
      return [...tracksForList].sort(
        (first, second) =>
          (second.playCount ?? 0) - (first.playCount ?? 0) ||
          (second.lastPlayedAt ?? 0) - (first.lastPlayedAt ?? 0),
      );
    }
    return tracksForList
      .map((track) => ({
        track,
        sortValue: trackSortValue(track, sortMode),
      }))
      .sort((first, second) => {
        const comparison =
          sortMode === 'dateAdded'
            ? first.track.addedAt - second.track.addedAt
            : compareMetadataValues(first.sortValue, second.sortValue) ||
              compareMetadataValues(first.track.title, second.track.title);
        return comparison * (sortDirection === 'ascending' ? 1 : -1);
      })
      .map(({ track }) => track);
  }, [browseMode, sortDirection, sortMode, tracksForList]);
  const selectedPlaylist = playlists.find((playlist) => playlist.id === selectedPlaylistId) ?? null;
  const listingPlaylists = browseMode === 'playlists' && selectedPlaylist === null;
  const aiAnalyzedCount = tracks.filter(
    (track) =>
      track.unavailable !== true &&
      track.aiAnalyzedAt !== undefined &&
      !track.aiError,
  ).length;
  const aiFailedCount = tracks.filter(
    (track) => track.unavailable !== true && track.aiError !== undefined,
  ).length;
  const visiblePlaylists = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return playlists
      .filter((playlist) => !query || playlist.name.toLocaleLowerCase().includes(query))
      .sort((first, second) => {
        const comparison =
          sortMode === 'dateAdded'
            ? first.createdAt - second.createdAt
            : compareMetadataValues(first.name, second.name);
        return comparison * (sortDirection === 'ascending' ? 1 : -1);
      });
  }, [playlists, search, sortDirection, sortMode]);
  const libraryItems = useMemo<LibraryListItem[]>(
    () => {
      if (listingPlaylists) {
        return visiblePlaylists.map((playlist) => ({ kind: 'playlist', playlist }));
      }
      if (listingGroups) return groupedLibrary.map((group) => ({ kind: 'group', group }));
      return sortedTracks.map((track) => ({ kind: 'track', track }));
    },
    [groupedLibrary, listingGroups, listingPlaylists, sortedTracks, visiblePlaylists],
  );
  const pendingAiTrackIds = tracks
    .filter(
      (track) =>
        track.unavailable !== true &&
        track.aiAnalysisVersion !== MUSIC_AI_ANALYSIS_VERSION && !track.aiError,
    )
    .map((track) => track.id)
    .join('|');

  const applyMusicAiResult = useCallback(
    async (result: Awaited<ReturnType<typeof processPendingMusicAiTracks>>) => {
      if (result.processedCount === 0) return;
      const updatesById = new Map(result.tracks.map((track) => [track.id, track]));
      await updateLibrary((currentTracks) =>
        currentTracks.map((track) => {
          const analyzedTrack = updatesById.get(track.id);
          if (!analyzedTrack || analyzedTrack.aiAnalyzedAt === undefined) return track;
          const updatedTrack: Track = {
            ...track,
            aiTags: analyzedTrack.aiTags ?? [],
            aiAnalyzedAt: analyzedTrack.aiAnalyzedAt,
            aiAnalysisVersion: analyzedTrack.aiAnalysisVersion,
          };
          if (analyzedTrack.aiError) updatedTrack.aiError = analyzedTrack.aiError;
          else delete updatedTrack.aiError;
          return updatedTrack;
        }),
      );
      await updatePlaylists((currentPlaylists) => [
        ...currentPlaylists.filter((playlist) => !playlist.generatedByAi),
        ...result.playlists.filter((playlist) => playlist.generatedByAi),
      ]);
      if (result.failedCount > 0) {
        const firstFailure = result.tracks
          .find((track) => track.aiError)
          ?.aiError?.split('\n', 1)[0];
        setNotice(
          `AI analysis could not read ${result.failedCount} audio ${
            result.failedCount === 1 ? 'file' : 'files'
          }. ${firstFailure ? `Details: ${firstFailure}. ` : ''}Other songs will continue to be analyzed.`,
        );
      }
    },
    [setNotice, updateLibrary, updatePlaylists],
  );

  useEffect(() => {
    if (!aiSettingsReady || Platform.OS === 'web') return;
    const updateBackgroundSchedule = aiEnabled && pendingAiTrackIds
      ? registerMusicAiBackgroundTask
      : unregisterMusicAiBackgroundTask;
    void updateBackgroundSchedule().catch((error: unknown) => {
      setNotice(`Could not update AI background scheduling: ${errorMessage(error)}`);
    });
  }, [aiEnabled, aiSettingsReady, pendingAiTrackIds]);

  useEffect(() => {
    let active = true;

    async function loadLibrary() {
      try {
        const saved = await AsyncStorage.getItem(LIBRARY_KEY);
        const parsed: unknown = saved ? JSON.parse(saved) : [];
        if (!Array.isArray(parsed)) {
          throw new Error('Your saved music library could not be read.');
        }

        const validTracks = parsed.filter(isTrack);
        const availableTracks: { track: Track; audio: Blob }[] = [];
        for (const track of validTracks) {
          if (Platform.OS === 'web') {
            if (!isWebTrackUri(track.uri)) continue;
            const audio = await loadWebAudio(track.id);
            if (audio) availableTracks.push({ track, audio });
            continue;
          }
          const file = new File(track.uri);
          if (file.exists) availableTracks.push({ track, audio: file });
        }
        const metadataReadFailures: string[] = [];
        const migratedTracks: Track[] = [];
        for (const { track, audio } of availableTracks) {
          let artworkUri = track.artworkUri;
          if (Platform.OS === 'web' && track.artworkUri === webArtworkUri(track.id)) {
            const artworkBlob = await loadWebArtwork(track.id);
            artworkUri = artworkBlob ? makeWebObjectUrl(artworkBlob) : undefined;
          }
          let customArtworkUri = track.customArtworkUri;
          if (Platform.OS === 'web' && track.customArtworkUri === webCustomArtworkUri(track.id)) {
            const customArtworkBlob = await loadWebCustomArtwork(track.id);
            customArtworkUri = customArtworkBlob ? makeWebObjectUrl(customArtworkBlob) : undefined;
          }
          if (
            Platform.OS !== 'web' &&
            customArtworkUri &&
            !new File(customArtworkUri).exists
          ) {
            customArtworkUri = undefined;
          }
          const playableTrack = {
            ...track,
            unavailable: false,
            uri: Platform.OS === 'web' ? makeWebObjectUrl(audio) : track.uri,
            artworkUri,
            customArtworkUri,
            lyrics: track.lyrics ?? track.metadata?.Lyrics,
          };
          if (
            track.metadataLoaded &&
            track.metadataVersion === TRACK_METADATA_VERSION
          ) {
            migratedTracks.push(playableTrack);
            continue;
          }
          try {
            const metadata = await readTrackMetadata(
              audio,
              track,
              track.id,
              makeWebObjectUrl,
            );
            migratedTracks.push({
              ...playableTrack,
              ...metadata,
              artworkUri: metadata.artworkUri ?? playableTrack.artworkUri,
            });
          } catch (error) {
            metadataReadFailures.push(track.fileName);
            console.warn(
              `Could not read audio tags for saved track ${track.fileName}: ${errorMessage(error)}`,
            );
            migratedTracks.push({
              ...playableTrack,
              metadata: track.metadata ?? fallbackTrackMetadata(audio, track).metadata,
              metadataVersion: TRACK_METADATA_VERSION,
              metadataLoaded: true,
            });
          }
        }
        const migratedTracksById = new Map(
          migratedTracks.map((track) => [track.id, track]),
        );
        const retainedTracks = validTracks.map((track) => {
          const migratedTrack = migratedTracksById.get(track.id);
          if (migratedTrack) return migratedTrack;
          return {
            ...track,
            unavailable: true,
            unavailableReason: track.sourceUri
              ? ('permission' as const)
              : ('missing' as const),
          };
        });
        const unavailableTrackCount = validTracks.length - availableTracks.length;
        if (active) {
          if (Platform.OS === 'web') {
            try {
              await reconcileWebAudioLibrary(validTracks.map((track) => track.id));
              const estimate = await getWebStorageEstimate();
              if (estimate.quota > 0 && estimate.usage / estimate.quota > 0.9) {
                setNotice('Browser music storage is nearly full. Remove unused songs or free browser storage.');
              }
            } catch (error) {
              setNotice(`Could not reconcile browser music storage: ${errorMessage(error)}`);
            }
          }
          setTracks(retainedTracks);
          const retainedIds = new Set(retainedTracks.map((track) => track.id));
          const reconciledQueue = playbackQueueRef.current.filter((track) =>
            retainedIds.has(track.id) && track.unavailable !== true,
          );
          playbackQueueRef.current = reconciledQueue;
          setPlaybackQueue(reconciledQueue);
          const libraryChanged = migratedTracks.some(
            (track) => {
              const savedTrack = parsed.find(
                (saved): saved is Track => isTrack(saved) && saved.id === track.id,
              );
              return (
                track.metadataVersion !== TRACK_METADATA_VERSION ||
                track.uri !== savedTrack?.uri ||
                savedTrack?.metadataVersion !== track.metadataVersion
              );
            },
          ) || validTracks.length !== parsed.length;
          if (libraryChanged) {
            await saveLibrary(retainedTracks);
          }
          const loadWarnings = [
            ...(unavailableTrackCount > 0
              ? [`${unavailableTrackCount} saved ${
                  unavailableTrackCount === 1 ? 'song is' : 'songs are'
                } currently inaccessible. They remain in your library; scan their folder again to restore access.`]
              : []),
            ...(metadataReadFailures.length > 0
              ? [`Tags could not be read for ${metadataReadFailures.length} saved ${
                  metadataReadFailures.length === 1 ? 'song' : 'songs'
                }; filename details remain available.`]
              : []),
          ];
          if (loadWarnings.length > 0) {
            setNotice(loadWarnings.join(' '));
          }
          if (!active && Platform.OS === 'web') {
            retainedTracks.forEach((track) => {
              if (migratedTracksById.has(track.id)) revokeWebObjectUrl(track.uri);
            });
          }
        }
      } catch (error) {
        if (active) setNotice(`Could not load your music library: ${errorMessage(error)}`);
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void loadLibrary();
    return () => {
      active = false;
    };
  }, [makeWebObjectUrl, saveLibrary]);

  useEffect(() => {
    if (
      !aiEnabled ||
      !aiSettingsReady ||
      Platform.OS === 'web' ||
      isLoading ||
      !playlistsReady
    ) {
      return;
    }
    if (!pendingAiTrackIds || isAiReanalyzingAll) return;

    let active = true;
    const runVersion = ++aiAnalysisEffectRunRef.current;
    void Promise.resolve()
      .then(() => {
        if (!active) return undefined;
        setIsAiAnalyzing(true);
        return processPendingMusicAiTracks(1);
      })
      .then(async (result) => {
        if (!active || !result) return;
        await applyMusicAiResult(result);
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not analyze music: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (aiAnalysisEffectRunRef.current === runVersion) {
          setIsAiAnalyzing(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    aiEnabled,
    aiSettingsReady,
    isLoading,
    pendingAiTrackIds,
    playlistsReady,
    isAiReanalyzingAll,
    applyMusicAiResult,
  ]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let active = true;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background' || state === 'inactive') {
        flushPendingListeningSeconds();
        listeningTrackRef.current = null;
        lastListeningWallTimeRef.current = 0;
        return;
      }
      if (state !== 'active') return;
      setDropFolderScanRequest((request) => request + 1);
      void withMusicStorageLock(async () => {
        try {
          const [savedLibrary, savedPlaylists] = await Promise.all([
            AsyncStorage.getItem(MUSIC_LIBRARY_KEY),
            AsyncStorage.getItem(MUSIC_PLAYLISTS_KEY),
          ]);
          let parsedLibrary: unknown = [];
          let parsedPlaylists: unknown = [];
          try {
            parsedLibrary = savedLibrary ? JSON.parse(savedLibrary) : [];
            parsedPlaylists = savedPlaylists ? JSON.parse(savedPlaylists) : [];
          } catch {
            throw new Error('Saved music data is malformed.');
          }
          if (!Array.isArray(parsedLibrary) || !parsedLibrary.every(isTrack)) {
            throw new Error('The saved music library could not be refreshed.');
          }
          if (!Array.isArray(parsedPlaylists) || !parsedPlaylists.every(isPlaylist)) {
            throw new Error('The saved playlists could not be refreshed.');
          }
          if (!active) return;

          const savedTracksById = new Map(parsedLibrary.map((track) => [track.id, track]));
          setTracks((currentTracks) =>
            currentTracks.map((track) => {
              const savedTrack = savedTracksById.get(track.id);
              if (
                !savedTrack ||
                savedTrack.aiAnalyzedAt === undefined ||
                (track.aiAnalyzedAt !== undefined &&
                  track.aiAnalyzedAt >= savedTrack.aiAnalyzedAt &&
                  track.aiAnalysisVersion === savedTrack.aiAnalysisVersion)
              ) {
                return track;
              }
              const refreshedTrack: Track = {
                ...track,
                aiTags: savedTrack.aiTags ?? [],
                aiAnalyzedAt: savedTrack.aiAnalyzedAt,
                aiAnalysisVersion: savedTrack.aiAnalysisVersion,
              };
              if (savedTrack.aiError) refreshedTrack.aiError = savedTrack.aiError;
              else delete refreshedTrack.aiError;
              return refreshedTrack;
            }),
          );
          await updatePlaylists((currentPlaylists) => [
            ...currentPlaylists.filter((playlist) => !playlist.generatedByAi),
            ...parsedPlaylists.filter((playlist) => playlist.generatedByAi),
          ]);
        } catch (error) {
          throw error;
        }
      }).catch((error: unknown) => {
        if (active) {
          setNotice(`Could not refresh background music analysis: ${errorMessage(error)}`);
        }
      });
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, [flushPendingListeningSeconds, updatePlaylists]);

  const changeEqualizerSettings = useCallback((settings: EqualizerSettings) => {
    try {
      equalizerFilters.current.forEach((filter, index) => {
        filter.gain.value = settings.enabled ? settings.bands[index] : 0;
      });
      setEqualizerSettings(settings);
    } catch (error) {
      setNotice(`Could not update equalizer output: ${errorMessage(error)}`);
    }
  }, [setNotice]);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(EQUALIZER_KEY)
      .then((saved) => {
        if (!active || saved === null) return;
        const parsed: unknown = JSON.parse(saved);
        if (!isEqualizerSettings(parsed)) {
          throw new Error('Saved equalizer settings are invalid.');
        }
        changeEqualizerSettings(parsed);
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not load equalizer settings: ${errorMessage(error)}`);
      })
      .finally(() => {
        if (active) setEqualizerLoaded(true);
      });

    return () => {
      active = false;
    };
  }, [changeEqualizerSettings]);

  useEffect(() => {
    if (!equalizerLoaded) return;
    const timeout = setTimeout(() => {
      void AsyncStorage.setItem(EQUALIZER_KEY, JSON.stringify(equalizerSettings)).catch(
        (error: unknown) => setNotice(`Could not save equalizer settings: ${errorMessage(error)}`),
      );
    }, 300);
    return () => clearTimeout(timeout);
  }, [equalizerLoaded, equalizerSettings]);

  useEffect(
    () => () => {
      equalizerSource.current?.disconnect();
      equalizerFilters.current.forEach((filter) => filter.disconnect());
      if (audioContext) {
        void audioContext.close().catch((error: unknown) => {
          console.warn(`Could not close the audio context: ${errorMessage(error)}`);
        });
      }
    },
    [audioContext],
  );

  const updateNotification = useCallback(
    (state: 'playing' | 'paused', elapsedTime = 0) => {
      if (!currentTrack) return;
      void PlaybackNotificationManager.show({
        title: currentTrack.title,
        artist: currentTrack.artist,
        duration: playback.duration,
        elapsedTime,
        state,
        skipInterval: 15,
      }).catch((error: unknown) => {
        setNotice(`Could not update playback controls: ${errorMessage(error)}`);
      });
    },
    [currentTrack, playback.duration, setNotice],
  );

  useEffect(() => {
    try {
      audioRef.current?.setPlaybackRate(playbackSpeed);
    } catch {
      // Playback speed is best-effort if the platform handle rejects it.
    }
  }, [playbackSpeed, currentTrack?.id]);

  const setPlaybackQueueSynced = useCallback((queue: Track[]) => {
    const availableQueue = reviewHelpers.filterAvailableTracks(queue) as Track[];
    playbackQueueRef.current = availableQueue;
    setPlaybackQueue(availableQueue);
  }, []);

  useEffect(() => {
    if (isLoading) return;
    let active = true;
    void AsyncStorage.getItem(PLAYBACK_SESSION_KEY)
      .then((saved) => {
        if (!saved || !active) return;
        const parsed: unknown = JSON.parse(saved);
        if (typeof parsed !== 'object' || parsed === null) return;
        const session = parsed as Record<string, unknown>;
        if (!Array.isArray(session.queueTrackIds)) return;
        const restoredQueue = session.queueTrackIds
          .filter((id): id is string => typeof id === 'string')
          .map((id) => tracksRef.current.find((track) => track.id === id))
          .filter((track): track is Track =>
            track !== undefined && track.unavailable !== true,
          );
        if (restoredQueue.length > 0) setPlaybackQueueSynced(restoredQueue);
        if (typeof session.currentTrackId === 'string') {
          const savedTrack = tracksRef.current.find(
            (track) => track.id === session.currentTrackId && track.unavailable !== true,
          );
          if (savedTrack) {
            currentTrackIdRef.current = savedTrack.id;
            lastRecordedPlayTrackRef.current = null;
            listeningTrackRef.current = null;
            lastListeningPositionRef.current = 0;
            lastListeningWallTimeRef.current = 0;
            crossfadeTriggeredRef.current = false;
            crossfadeIncomingRef.current = false;
            setActiveAudioSlot('a');
            setCurrentTrack(savedTrack);
            if (typeof session.position === 'number' && Number.isFinite(session.position)) {
              restoredPositionRef.current = Math.max(0, session.position);
              setPlayback((status) => ({
                ...status,
                currentTime: restoredPositionRef.current ?? 0,
                playing: false,
              }));
            }
          }
        }
        if (typeof session.shuffle === 'boolean') setIsShuffling(session.shuffle);
        if (typeof session.repeat === 'boolean') setIsRepeating(session.repeat);
        if (typeof session.repeatAll === 'boolean') setIsRepeatAll(session.repeatAll);
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not restore playback session: ${errorMessage(error)}`);
      });
    return () => {
      active = false;
    };
  }, [isLoading, setPlaybackQueueSynced]);

  const playTrack = (track: Track, queue?: Track[]) => {
    if (track.unavailable === true) {
      setNotice('This track is unavailable. Restore source access or rescan the folder.');
      return;
    }
    flushPendingListeningSeconds();
    if (crossfadeIntervalRef.current !== null) {
      clearInterval(crossfadeIntervalRef.current);
      crossfadeIntervalRef.current = null;
    }
    crossfadeTriggeredRef.current = false;
    crossfadeIncomingRef.current = false;
    setActiveAudioSlot('a');
    setIncomingTrack(null);
    audioRef.current = audioRefA.current;
    try {
      audioRef.current?.setVolume(playerVolume);
    } catch {
      // Volume restoration is best-effort.
    }
    if (queue) {
      const availableTracks = queue.filter((item) => item.id !== track.id);
      setPlaybackQueueSynced(
        isShuffling
          ? [track, ...shuffleTracks(availableTracks)]
          : queue.some((item) => item.id === track.id)
            ? queue
            : [track, ...queue],
      );
    }
    if (currentTrack?.id === track.id) {
      try {
        audioRef.current?.seekToTime(0);
        audioRef.current?.play();
        updateNotification('playing', 0);
      } catch (error) {
        setNotice(`Could not restart this song: ${errorMessage(error)}`);
      }
      return;
    }
    currentTrackIdRef.current = track.id;
    lastRecordedPlayTrackRef.current = null;
    crossfadeTriggeredRef.current = false;
    listeningTrackRef.current = null;
    lastListeningPositionRef.current = 0;
    lastListeningWallTimeRef.current = 0;
    lastListeningWallTimeRef.current = 0;
    setPlayback({ currentTime: 0, duration: 0, playing: false });
    setCurrentTrack(track);
    setNotice('');
  };

  const startShuffle = (queue: Track[]) => {
    if (queue.length === 0) return;
    const shuffledQueue = shuffleTracks(queue);
    setIsShuffling(true);
    playTrack(shuffledQueue[0], shuffledQueue);
  };

  const toggleShuffle = () => {
    if (isShuffling) {
      setIsShuffling(false);
      const restoredQueue = currentTrack
        ? [currentTrack, ...sortedTracks.filter((track) => track.id !== currentTrack.id)]
        : sortedTracks;
      setPlaybackQueueSynced(restoredQueue);
      return;
    }

    const queue = playbackQueueRef.current.length > 0 ? playbackQueueRef.current : sortedTracks;
    const remainingTracks = queue.filter((track) => track.id !== currentTrack?.id);
    setPlaybackQueueSynced(
      currentTrack
        ? [currentTrack, ...shuffleTracks(remainingTracks)]
        : shuffleTracks(queue),
    );
    setIsShuffling(true);
  };

  const addTracksToQueue = (tracksToAdd: Track[], label: string) => {
    const queue = playbackQueueRef.current;
    const queuedIds = new Set(queue.map((track) => track.id));
    const additions = tracksToAdd.filter((track) => {
      if (track.unavailable === true) return false;
      if (queuedIds.has(track.id)) return false;
      queuedIds.add(track.id);
      return true;
    });
    if (additions.length === 0) {
      setNotice(`${label} is already in the playback queue.`);
      return;
    }
    setPlaybackQueueSynced([...queue, ...additions]);
    setNotice(
      `${additions.length} ${additions.length === 1 ? 'song' : 'songs'} added to the playback queue.`,
    );
  };

  const moveQueueTrack = useCallback((trackId: string, targetIndex: number) => {
    const queue = playbackQueueRef.current;
    const sourceIndex = queue.findIndex((track) => track.id === trackId);
    if (sourceIndex < 0 || queue.length < 2) return;
    const boundedTarget = Math.max(0, Math.min(targetIndex, queue.length - 1));
    if (sourceIndex === boundedTarget) return;
    const reordered = [...queue];
    const [movedTrack] = reordered.splice(sourceIndex, 1);
    reordered.splice(boundedTarget, 0, movedTrack);
    if (reduceMotion) {
      playbackQueueRef.current = reordered;
      setPlaybackQueue(reordered);
      return;
    }
    if (Platform.OS === 'web') {
      const nextOffsets = new Map(queueRowOffsets);
      const activeAnimations: Animated.CompositeAnimation[] = [];
      queue.forEach((track, previousIndex) => {
        const nextIndex = reordered.findIndex((item) => item.id === track.id);
        if (previousIndex === nextIndex) return;
        const offset = nextOffsets.get(track.id) ?? new Animated.Value(0);
        nextOffsets.set(track.id, offset);
        offset.stopAnimation();
        offset.setValue((previousIndex - nextIndex) * 65);
        activeAnimations.push(
          Animated.timing(offset, {
            toValue: 0,
            duration: 240,
            useNativeDriver: false,
          }),
        );
      });
      setQueueRowOffsets(nextOffsets);
      requestAnimationFrame(() => Animated.parallel(activeAnimations).start());
    } else {
      LayoutAnimation.configureNext({
        duration: 240,
        update: {
          type: LayoutAnimation.Types.spring,
          springDamping: 0.8,
        },
      });
    }
    playbackQueueRef.current = reordered;
    setPlaybackQueue(reordered);
  }, [queueRowOffsets, reduceMotion]);

  const removeQueueTrack = (track: Track, index: number) => {
    const updatedQueue = playbackQueueRef.current.filter((item) => item.id !== track.id);
    playbackQueueRef.current = updatedQueue;
    setPlaybackQueue(updatedQueue);
    if (currentTrack?.id !== track.id) return;

    if (updatedQueue.length > 0) {
      playTrack(updatedQueue[Math.min(index, updatedQueue.length - 1)]);
      return;
    }

    audioRef.current?.pause();
    currentTrackIdRef.current = null;
    setCurrentTrack(null);
    setPlayback({ currentTime: 0, duration: 0, playing: false });
    void PlaybackNotificationManager.hide().catch((error: unknown) => {
      setNotice(`Could not close playback controls: ${errorMessage(error)}`);
    });
  };

  const changeVolume = (value: number) => {
    volumeChangeVersion.current += 1;
    setPlayerVolume(value);
    if (Platform.OS === 'web') {
      try {
        audioRef.current?.setVolume(value);
      } catch (error) {
        setNotice(`Could not change playback volume: ${errorMessage(error)}`);
      }
      return;
    }

    void VolumeManager.setVolume(value, {
      showUI: false,
      ...(Platform.OS === 'android' ? { type: 'music' as const } : {}),
    }).catch((error: unknown) => {
      setNotice(`Could not change system media volume: ${errorMessage(error)}`);
      void VolumeManager.getVolume()
        .then(({ volume }) => setPlayerVolume(volume))
        .catch((readError: unknown) => {
          setNotice(`Could not refresh system media volume: ${errorMessage(readError)}`);
        });
    });
  };

  const openPlayer = () => {
    if (Platform.OS === 'web') {
      setIsPlayerOpen(true);
      return;
    }

    const requestVersion = volumeChangeVersion.current;
    void VolumeManager.getVolume()
      .then(({ volume }) => {
        if (volumeChangeVersion.current === requestVersion) setPlayerVolume(volume);
        setIsPlayerOpen(true);
      })
      .catch((error: unknown) => {
        setNotice(`Could not read system media volume: ${errorMessage(error)}`);
        setIsPlayerOpen(true);
      });
  };

  const moveTrack = (direction: 1 | -1) => {
    const queue = playbackQueueRef.current;
    if (queue.length === 0) return;
    const currentIndex = queue.findIndex((track) => track.id === currentTrack?.id);
    if (currentIndex < 0) {
      if (direction < 0) return;
      playTrack(queue[0]);
      return;
    }
    const nextIndex = currentIndex + direction;
    if (nextIndex < 0 || nextIndex >= queue.length) return;
    if (currentTrack && !isRepeating && !isRepeatAll) {
      const now = epochTime();
      void updateLibrary((currentTracks) =>
        currentTracks.map((track) =>
          track.id === currentTrack.id
            ? { ...track, skippedCount: (track.skippedCount ?? 0) + 1, lastPlayedAt: now }
            : track,
        ),
      ).catch((error: unknown) => {
        setNotice(`Could not save skip statistics: ${errorMessage(error)}`);
      });
    }
    playTrack(queue[nextIndex]);
  };
  const togglePlayback = () => {
    if (!currentTrack) {
      const queue =
        isShuffling && playbackQueue.length > 0
          ? playbackQueue
          : sortedTracks.length > 0
            ? sortedTracks
            : tracks;
      if (queue[0]) playTrack(queue[0], queue);
      return;
    }
    if (playback.playing) {
      audioRef.current?.pause();
      updateNotification('paused', playback.currentTime);
    } else {
      audioRef.current?.play();
      updateNotification('playing', playback.currentTime);
    }
  };

  const seekTo = (position: number) => {
    try {
      flushPendingListeningSeconds();
      audioRef.current?.seekToTime(position);
      updateNotification(playback.playing ? 'playing' : 'paused', position);
    } catch (error) {
      setNotice(`Could not change playback position: ${errorMessage(error)}`);
    }
  };

  const stopSeeking = () => {
    if (seekHoldIntervalRef.current !== null) {
      clearInterval(seekHoldIntervalRef.current);
      seekHoldIntervalRef.current = null;
    }
  };

  const startSeeking = (direction: 1 | -1) => {
    stopSeeking();
    seekHoldActiveRef.current = true;
    seekHoldPositionRef.current = playback.currentTime;
    const seekByStep = () => {
      if (playback.duration <= 0) return;
      seekHoldPositionRef.current = Math.max(
        0,
        Math.min(seekHoldPositionRef.current + direction * 5, playback.duration),
      );
      seekTo(seekHoldPositionRef.current);
    };
    seekByStep();
    seekHoldIntervalRef.current = setInterval(seekByStep, 500);
  };

  useEffect(
    () => () => {
      if (seekHoldIntervalRef.current !== null) {
        clearInterval(seekHoldIntervalRef.current);
      }
    },
    [],
  );

  const onAudioStatus = (
    trackId: string,
    status: { currentTime: number; duration: number; playing: boolean },
  ) => {
      if (currentTrackIdRef.current !== trackId) return;
      setPlayback(status);
      if (!status.playing) {
        if (crossfadeIntervalRef.current !== null) {
          clearInterval(crossfadeIntervalRef.current);
          crossfadeIntervalRef.current = null;
        }
        crossfadeTriggeredRef.current = false;
        crossfadeIncomingRef.current = false;
        try {
          audioRef.current?.setVolume(playerVolume);
        } catch {
          // Volume restoration is best-effort.
        }
      }
      if (status.playing && status.duration > 0) {
        if (listeningTrackRef.current !== trackId) {
          listeningTrackRef.current = trackId;
          lastListeningPositionRef.current = status.currentTime;
          lastListeningWallTimeRef.current = monotonicWallTime();
        } else {
          const wallElapsed = (monotonicWallTime() - lastListeningWallTimeRef.current) / 1000;
          const positionElapsed = status.currentTime - lastListeningPositionRef.current;
          if (
            positionElapsed > 0 &&
            positionElapsed <= 5 &&
            wallElapsed > 0 &&
            wallElapsed <= 5
          ) {
            const elapsedSeconds = Math.min(positionElapsed, wallElapsed);
            pendingListeningSecondsRef.current.set(
              trackId,
              (pendingListeningSecondsRef.current.get(trackId) ?? 0) + elapsedSeconds,
            );
          }
          lastListeningPositionRef.current = status.currentTime;
          lastListeningWallTimeRef.current = monotonicWallTime();
        }

        const pendingSeconds = pendingListeningSecondsRef.current.get(trackId) ?? 0;
        if (pendingSeconds >= 5) {
          const secondsToPersist = Math.floor(pendingSeconds);
          pendingListeningSecondsRef.current.set(trackId, pendingSeconds - secondsToPersist);
          void updateLibrary((currentTracks) =>
            currentTracks.map((track) => {
              if (track.id !== trackId) return track;
              const date = new Date();
              const day = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
              const dailyListening = {
                ...(track.dailyListening ?? {}),
                [day]: ((track.dailyListening ?? {})[day] ?? 0) + secondsToPersist,
              };
              return {
                ...track,
                duration: status.duration,
                listeningSeconds: (track.listeningSeconds ?? 0) + secondsToPersist,
                dailyListening,
              };
            }),
          ).catch((error: unknown) => {
            setNotice(`Could not save listening statistics: ${errorMessage(error)}`);
          });
        }

        if (
          crossfadeSeconds > 0 &&
          !crossfadeTriggeredRef.current &&
          status.duration - status.currentTime <= crossfadeSeconds &&
          !isRepeating &&
          !isRepeatAll
        ) {
          const currentIndex = playbackQueueRef.current.findIndex(
            (item) => item.id === trackId,
          );
          const nextTrack =
            currentIndex >= 0
              ? playbackQueueRef.current[currentIndex + 1]
              : undefined;
          if (
            !nextTrack ||
            nextTrack.unavailable === true ||
            currentIndex < 0
          ) {
            try {
              audioRef.current?.setVolume(playerVolume);
            } catch {
              // Volume restoration is best-effort.
            }
            return;
          }
          setIncomingTrack(nextTrack);
          crossfadeTriggeredRef.current = true;
          crossfadeIncomingRef.current = true;
          if (crossfadeIntervalRef.current !== null) {
            clearInterval(crossfadeIntervalRef.current);
          }
          let elapsedMs = 0;
          const durationMs = crossfadeSeconds * 1000;
          crossfadeIntervalRef.current = setInterval(() => {
            elapsedMs += 100;
            const gains = reviewHelpers.crossfadeGains(elapsedMs, durationMs);
            try {
              audioRef.current?.setVolume(playerVolume * gains.outgoing);
              const incomingSlot = activeAudioSlot === 'a'
                ? audioRefB.current
                : audioRefA.current;
              incomingSlot?.setVolume(
                playerVolume * gains.incoming,
              );
            } catch {
              // Volume fading is best-effort if the platform handle rejects it.
            }
            if (elapsedMs >= durationMs) {
              if (crossfadeIntervalRef.current !== null) {
                clearInterval(crossfadeIntervalRef.current);
                crossfadeIntervalRef.current = null;
              }
              try {
                audioRef.current?.setVolume(0);
                const incomingSlot = activeAudioSlot === 'a'
                  ? audioRefB.current
                  : audioRefA.current;
                incomingSlot?.setVolume(playerVolume);
              } catch {
                // Volume fading is best-effort if the platform handle rejects it.
              }
              const incomingSlot = activeAudioSlot === 'a' ? 'b' : 'a';
              const incomingHandle = incomingSlot === 'a' ? audioRefA.current : audioRefB.current;
              const outgoingHandle = activeAudioSlot === 'a' ? audioRefA.current : audioRefB.current;
              outgoingHandle?.pause();
              flushPendingListeningSeconds();
              crossfadeIncomingRef.current = false;
              crossfadeTriggeredRef.current = false;
              listeningTrackRef.current = null;
              lastListeningPositionRef.current = 0;
              lastListeningWallTimeRef.current = 0;
              currentTrackIdRef.current = nextTrack.id;
              lastRecordedPlayTrackRef.current = null;
              setActiveAudioSlot(incomingSlot);
              audioRef.current = incomingHandle;
              setCurrentTrack(nextTrack);
              setIncomingTrack(null);
              setPlayback({ currentTime: 0, duration: 0, playing: true });
              incomingHandle?.play();
              updateNotification('playing', 0);
            }
          }, 100);
        }
      }
  };

  const onAudioLoad = useCallback((
    trackId: string,
    slot: 'a' | 'b',
  ) => {
    const isActiveSlot = slot === activeAudioSlot;
    if (isActiveSlot && currentTrackIdRef.current !== trackId) return;
    if (!isActiveSlot && incomingTrack?.id !== trackId) return;
    const element = slot === 'a' ? audioRefA.current : audioRefB.current;
    if (!element) {
      setNotice('The audio player did not initialize correctly.');
      return;
    }
    if (isActiveSlot && restoredPositionRef.current !== null) {
      const restoredPosition = restoredPositionRef.current;
      restoredPositionRef.current = null;
      try {
        element.seekToTime(restoredPosition);
      } catch {
        // Restored playback position is best-effort.
      }
      setPlayback((status) => ({
        ...status,
        currentTime: restoredPosition,
        playing: false,
      }));
    }

    try {
      if (Platform.OS === 'web') {
        element.setPlaybackRate(playbackSpeed);
        element.setVolume(crossfadeIncomingRef.current ? 0 : playerVolume);
        if (isActiveSlot) {
          element.play();
        } else if (crossfadeIncomingRef.current) {
          element.setVolume(0);
          element.play();
        }
        if (isActiveSlot) updateNotification('playing');
        return;
      }
      if (!audioContext) {
        throw new Error('The audio processing context is unavailable.');
      }
      element.setPlaybackRate(playbackSpeed);
      element.setVolume(isActiveSlot ? playerVolume : 0);

      if (Platform.OS === 'ios') {
        try {
          AudioManager.setSystemOptions({
            ios: {
              category: 'playback',
              mode: 'default',
              options: ['allowBluetoothA2DP', 'allowAirPlay'],
            },
          });
        } catch (error) {
          setNotice(`Could not configure Bluetooth audio playback: ${errorMessage(error)}`);
        }
      }

      let nextSource: MediaElementAudioSourceNode | null = null;
      const nextFilters: BiquadFilterNode[] = [];
      try {
        if (!isActiveSlot) {
          incomingEqualizerSource.current?.disconnect();
          nextSource = audioContext.createMediaElementSource(element);
          if (equalizerFilters.current.length > 0) {
            nextSource.connect(equalizerFilters.current[0]);
          } else {
            nextSource.connect(audioContext.destination);
          }
          incomingEqualizerSource.current = nextSource;
        } else {
        equalizerSource.current?.disconnect();
        equalizerFilters.current.forEach((filter) => filter.disconnect());
        nextSource = audioContext.createMediaElementSource(element);
        EQUALIZER_BANDS.forEach((band, index) => {
          const filter = audioContext.createBiquadFilter();
          filter.type = 'peaking';
          filter.frequency.value = band.frequency;
          filter.Q.value = 1;
          filter.gain.value = equalizerSettings.enabled ? equalizerSettings.bands[index] : 0;
          nextFilters.push(filter);
        });

        nextSource.connect(nextFilters[0]);
        for (let index = 0; index < nextFilters.length - 1; index += 1) {
          nextFilters[index].connect(nextFilters[index + 1]);
        }
        nextFilters[nextFilters.length - 1].connect(audioContext.destination);
        equalizerSource.current = nextSource;
        equalizerFilters.current = nextFilters;
        }
      } catch (error) {
        nextSource?.disconnect();
        nextFilters.forEach((filter) => filter.disconnect());
        if (isActiveSlot) {
          equalizerSource.current?.disconnect();
          equalizerFilters.current.forEach((filter) => filter.disconnect());
          equalizerSource.current = null;
          equalizerFilters.current = [];
        } else {
          incomingEqualizerSource.current?.disconnect();
          incomingEqualizerSource.current = null;
        }
        if (nextSource) {
          try {
            nextSource.connect(audioContext.destination);
            if (isActiveSlot) equalizerSource.current = nextSource;
            else incomingEqualizerSource.current = nextSource;
            setNotice(`Equalizer unavailable; playing without processing: ${errorMessage(error)}`);
          } catch (fallbackError) {
            setNotice(
              `Equalizer and direct audio fallback are unavailable: ${errorMessage(fallbackError)}`,
            );
          }
        }
        if (isActiveSlot && equalizerSource.current === null) {
          setNotice(`Equalizer unavailable; playing without processing: ${errorMessage(error)}`);
        }
      }

      void (async () => {
        if (isActiveSlot && currentTrackIdRef.current !== trackId) return;
        if (Platform.OS === 'android' && !notificationPermissionRequested.current) {
          notificationPermissionRequested.current = true;
          try {
            const existingPermission = await AudioManager.checkNotificationPermissions();
            const permission =
              existingPermission === 'Granted'
                ? existingPermission
                : await AudioManager.requestNotificationPermissions();
            if (permission !== 'Granted') {
              setNotice('Allow notifications to use Android background playback controls.');
            }
          } catch (error) {
            setNotice(`Could not request playback notifications: ${errorMessage(error)}`);
          }
        }

        try {
          if (isActiveSlot && currentTrackIdRef.current !== trackId) return;
          await audioContext.resume();
          if (isActiveSlot && currentTrackIdRef.current !== trackId) return;
          if (isActiveSlot) {
            element.play();
          } else if (crossfadeIncomingRef.current) {
            element.setVolume(0);
            element.play();
          }
          if (isActiveSlot) updateNotification('playing');
        } catch (error) {
          setNotice(`Could not start audio playback: ${errorMessage(error)}`);
        }
      })();
    } catch (error) {
      setNotice(`Could not apply the equalizer: ${errorMessage(error)}`);
    }
  }, [activeAudioSlot, audioContext, equalizerSettings, incomingTrack, playerVolume, playbackSpeed, setNotice, updateNotification]);

  const onAudioError = (trackId: string, error: Error) => {
    if (currentTrackIdRef.current !== trackId) return;
    setPlayback((status) => ({ ...status, playing: false }));
    const unavailableTrack = tracksRef.current.find((track) => track.id === trackId);
    if (unavailableTrack?.unavailable) {
      const reason =
        unavailableTrack.unavailableReason === 'permission'
          ? 'Source folder access was revoked.'
          : unavailableTrack.unavailableReason === 'unsupported'
            ? 'Its audio format is unsupported.'
            : 'The source file is missing or no longer accessible.';
      setNotice(`Could not play this track: ${reason}`);
      return;
    }
    const unsupported =
      /unsupported|codec|format|not supported|invalid/i.test(error.message);
    if (unsupported) {
      void updateLibrary((currentTracks) =>
        currentTracks.map((track) =>
          track.id === trackId
            ? { ...track, unavailable: true, unavailableReason: 'unsupported' }
            : track,
        ),
      ).catch(() => undefined);
      setNotice('This track could not be played because its audio format is unsupported.');
      return;
    }
    setNotice(
      `Could not play this audio file. Its format may not be supported on this device: ${error.message}`,
    );
  };

  const onAudioPlay = (trackId: string) => {
    if (currentTrackIdRef.current !== trackId) return;
    setPlayback((status) => ({ ...status, playing: true }));
    if (lastRecordedPlayTrackRef.current !== trackId) {
      lastRecordedPlayTrackRef.current = trackId;
      void updateLibrary((currentTracks) =>
        currentTracks.map((track) =>
          track.id === trackId
            ? {
                ...track,
                playCount: (track.playCount ?? 0) + 1,
                lastPlayedAt: Date.now(),
                firstPlayedAt: track.firstPlayedAt ?? Date.now(),
              }
            : track,
        ),
      ).catch((error: unknown) => {
        setNotice(`Could not save listening history: ${errorMessage(error)}`);
      });
    }
    updateNotification('playing', playback.currentTime);
  };

  const onAudioPause = (trackId: string) => {
    if (currentTrackIdRef.current !== trackId) return;
    flushPendingListeningSeconds();
    listeningTrackRef.current = null;
    lastListeningWallTimeRef.current = 0;
    setPlayback((status) => ({ ...status, playing: false }));
    updateNotification('paused', playback.currentTime);
  };

  const onAudioEnded = (trackId: string) => {
    if (currentTrackIdRef.current !== trackId) return;
    if (isRepeating) return;
    flushPendingListeningSeconds();
    void updateLibrary((currentTracks) =>
      currentTracks.map((track) =>
        track.id === trackId
          ? {
              ...track,
              completedCount: (track.completedCount ?? 0) + 1,
              lastPlayedAt: Date.now(),
              firstPlayedAt: track.firstPlayedAt ?? Date.now(),
            }
          : track,
      ),
    ).catch((error: unknown) => {
      setNotice(`Could not save completion statistics: ${errorMessage(error)}`);
    });
    crossfadeTriggeredRef.current = false;
    crossfadeIncomingRef.current = false;
    if (crossfadeIntervalRef.current !== null) {
      clearInterval(crossfadeIntervalRef.current);
      crossfadeIntervalRef.current = null;
    }
    listeningTrackRef.current = null;
    lastListeningPositionRef.current = 0;
    try {
      audioRef.current?.setVolume(playerVolume);
    } catch {
      // Volume restore is best-effort.
    }
    setPlayback((status) => ({ ...status, playing: false }));
    if (gaplessPlayback && incomingTrack && incomingTrack.unavailable !== true) {
      const incomingSlot = activeAudioSlot === 'a' ? 'b' : 'a';
      const incomingHandle =
        incomingSlot === 'a' ? audioRefA.current : audioRefB.current;
      currentTrackIdRef.current = incomingTrack.id;
      lastRecordedPlayTrackRef.current = null;
      setActiveAudioSlot(incomingSlot);
      audioRef.current = incomingHandle;
      setCurrentTrack(incomingTrack);
      setIncomingTrack(null);
      incomingHandle?.setVolume(playerVolume);
      incomingHandle?.setPlaybackRate(playbackSpeed);
      incomingHandle?.play();
      setPlayback({ currentTime: 0, duration: incomingTrack.duration ?? 0, playing: true });
      updateNotification('playing', 0);
      return;
    }
    const currentIndex = playbackQueue.findIndex((track) => track.id === trackId);
    if (currentIndex >= 0 && currentIndex < playbackQueue.length - 1) {
      moveTrack(1);
    } else {
      if (isRepeatAll && playbackQueue.length > 0) {
        playTrack(playbackQueue[0], playbackQueue);
        return;
      }
      setPlayback((status) => ({ ...status, currentTime: status.duration, playing: false }));
      void PlaybackNotificationManager.hide().catch((error: unknown) => {
        setNotice(`Could not close playback controls: ${errorMessage(error)}`);
      });
    }
  };

  useEffect(() => {
    notificationActions.current = {
      play: () => audioRef.current?.play(),
      pause: () => audioRef.current?.pause(),
      next: () => moveTrack(1),
      previous: () => moveTrack(-1),
      seek: (seconds) => seekTo(seconds),
      stop: () => {
        audioRef.current?.pause();
        setPlayback((status) => ({ ...status, playing: false }));
      },
    };
  });

  useEffect(() => {
    const subscriptions = [
      PlaybackNotificationManager.addEventListener('playbackNotificationPlay', () =>
        notificationActions.current.play(),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationPause', () =>
        notificationActions.current.pause(),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationNextTrack', () =>
        notificationActions.current.next(),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationPreviousTrack', () =>
        notificationActions.current.previous(),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationSeekTo', (event) =>
        notificationActions.current.seek(event.value),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationStop', () =>
        notificationActions.current.stop(),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationDismissed', () =>
        notificationActions.current.stop(),
      ),
    ];

    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);

  const importAudioFiles = useCallback(async (
    assets: ImportAudioAsset[],
    source: 'files' | 'folder',
    cleanup: {
      copiedFiles: File[];
      savedWebFiles: string[];
      createdWebUrls: string[];
    },
    {
      showNotice = true,
      copyToAppStorage = true,
      onProgress,
    }: {
      showNotice?: boolean;
      copyToAppStorage?: boolean;
      onProgress?: (processed: number, total: number) => void;
    } = {},
  ) => {
    const unavailableTracksBySourceUri = new Map(
      Platform.OS === 'web'
        ? []
        : tracksRef.current.flatMap((track) =>
            track.sourceUri && !new File(track.uri).exists
              ? [[track.sourceUri, track] as const]
              : [],
          ),
    );
    const knownSourceUris = new Set(
      tracksRef.current.flatMap((track) => [track.sourceUri, track.uri].filter(Boolean) as string[]),
    );
    const audioAssets = assets.filter(
      (asset) =>
        isAudioAsset(asset) &&
        (!asset.sourceUri ||
          !knownSourceUris.has(asset.sourceUri) ||
          unavailableTracksBySourceUri.has(asset.sourceUri)),
    );
    if (audioAssets.length === 0) {
      if (showNotice) {
        setNotice(
          source === 'folder'
            ? 'No supported audio files were found in that folder.'
            : 'No supported audio files were selected.',
        );
      }
      return { importedCount: 0, failedCount: 0 };
    }

    const musicDirectory =
      Platform.OS === 'web' || !copyToAppStorage
        ? null
        : new Directory(Paths.document, MUSIC_FOLDER);
    musicDirectory?.create({ intermediates: true, idempotent: true });

    const importedTracks: Track[] = [];
    let metadataReadFailures = 0;
    let importFailures = 0;
    let firstImportError = '';
    let metadataPersistenceError = '';
    for (const [assetIndex, asset] of audioAssets.entries()) {
      const fallback = trackDetails(asset.name);
      const unavailableTrack = asset.sourceUri
        ? unavailableTracksBySourceUri.get(asset.sourceUri)
        : undefined;
      const id = unavailableTrack?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const addedAt = unavailableTrack?.addedAt ?? Date.now() + assetIndex;
      let savedWebAudioId: string | null = null;
      let createdWebUrl: string | null = null;
      let copiedFile: File | null = null;
      let importedTrack: Track;
      try {
        if (Platform.OS === 'web') {
          if (!asset.file) {
            throw new Error(`The browser could not access ${asset.name}. Please choose it again.`);
          }
          await saveWebAudio(id, asset.file);
          savedWebAudioId = id;
          const uri = makeWebObjectUrl(asset.file);
          createdWebUrl = uri;
          importedTrack = {
            id,
            uri,
            fileName: asset.name,
            sourceUri: asset.sourceUri,
            ...fallbackTrackMetadata(asset.file, fallback),
            addedAt,
          };
        } else {
          if (!asset.uri) {
            throw new Error(`The selected audio file ${asset.name} is not available.`);
          }
          const sourceFile = new File(asset.uri);
          let trackUri = sourceFile.uri;
          if (copyToAppStorage) {
            const safeName = asset.name.replace(/[\\/:*?"<>|]/g, '_') || 'audio';
            const destination = new File(musicDirectory!, `${id}-${safeName}`);
            copiedFile = destination;
            await sourceFile.copy(destination);
            trackUri = destination.uri;
          }
          importedTrack = {
            ...unavailableTrack,
            id,
            uri: trackUri,
            fileName: asset.name,
            sourceUri: copyToAppStorage ? asset.sourceUri : sourceFile.uri,
            ...fallbackTrackMetadata(copyToAppStorage ? copiedFile! : sourceFile, fallback),
            addedAt,
          };
        }

        await persistImportedTrack(importedTrack);
        importedTracks.push(importedTrack);
        if (copiedFile) cleanup.copiedFiles.push(copiedFile);
        if (savedWebAudioId) cleanup.savedWebFiles.push(savedWebAudioId);
        if (createdWebUrl) cleanup.createdWebUrls.push(createdWebUrl);
      } catch (error) {
        importFailures += 1;
        firstImportError ||= `${asset.name}: ${errorMessage(error)}`;
        console.warn(`Could not add ${asset.name}: ${errorMessage(error)}`);
        if (createdWebUrl) revokeWebObjectUrl(createdWebUrl);
        if (savedWebAudioId) {
          try {
            await removeWebAudio(savedWebAudioId);
          } catch (cleanupError) {
            console.warn(
              `Could not clean up ${asset.name}: ${errorMessage(cleanupError)}`,
            );
          }
        }
        if (copiedFile?.exists) {
          try {
            copiedFile.delete();
          } catch (cleanupError) {
            console.warn(
              `Could not clean up ${asset.name}: ${errorMessage(cleanupError)}`,
            );
          }
        }
        onProgress?.(assetIndex + 1, audioAssets.length);
        continue;
      }

      const metadataFile = Platform.OS === 'web'
        ? asset.file
        : copiedFile ?? (asset.uri ? new File(asset.uri) : null);
      if (!metadataFile) {
        onProgress?.(assetIndex + 1, audioAssets.length);
        continue;
      }

      try {
        const metadata = await readTrackMetadata(
          metadataFile,
          fallback,
          id,
          makeWebObjectUrl,
          cleanup.copiedFiles,
        );
        const enrichedTrack = { ...importedTrack, ...metadata };
        try {
          await persistImportedTrack(enrichedTrack);
          const importedIndex = importedTracks.findIndex((track) => track.id === id);
          if (importedIndex >= 0) importedTracks[importedIndex] = enrichedTrack;
        } catch (error) {
          metadataPersistenceError ||= errorMessage(error);
        }
      } catch (error) {
        metadataReadFailures += 1;
        console.warn(
          `Could not read audio tags for ${asset.name}: ${errorMessage(error)}`,
        );
      }
      onProgress?.(assetIndex + 1, audioAssets.length);
    }

    if (importedTracks.length === 0 && importFailures > 0) {
      if (showNotice) setNotice(`Could not add songs: ${firstImportError}`);
      return { importedCount: 0, failedCount: importFailures };
    }

    const songCount = importedTracks.length;
    const importMessage =
      !copyToAppStorage
        ? `${songCount} ${songCount === 1 ? 'song was' : 'songs were'} added without copying audio into WaveDeck.`
        : source === 'folder'
        ? `${songCount} ${songCount === 1 ? 'song' : 'songs'} imported from the folder.`
        : songCount === 1
          ? '1 song added to your offline library.'
          : `${songCount} songs added to your offline library.`;
    if (showNotice) {
      setNotice(
        [
          importMessage,
          importFailures > 0
            ? `${importFailures} ${importFailures === 1 ? 'file could not' : 'files could'} not be added${
                firstImportError ? ` (${firstImportError})` : ''
              }.`
            : '',
          metadataPersistenceError
            ? `Metadata changes could not be saved: ${metadataPersistenceError}`
            : '',
          metadataReadFailures > 0
            ? `Tags could not be read for ${metadataReadFailures} ${
                metadataReadFailures === 1 ? 'file' : 'files'
              }; filename details were used where possible.`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    }
    return { importedCount: importedTracks.length, failedCount: importFailures };
  }, [makeWebObjectUrl, persistImportedTrack]);

  const toggleAiFeatures = async () => {
    if (!aiSettingsReady || Platform.OS === 'web') return;
    const enabled = !aiEnabled;
    try {
      await AsyncStorage.setItem(MUSIC_AI_ENABLED_KEY, enabled ? 'true' : 'false');
      setAiEnabled(enabled);
      if (!enabled) setIsAiAnalyzing(false);
      setNotice(enabled ? 'On-device music analysis enabled.' : 'AI music analysis disabled.');
    } catch (error) {
      setNotice(`Could not save AI feature setting: ${errorMessage(error)}`);
    }
  };

  const retryFailedAiAnalysis = async () => {
    if (!aiEnabled || aiFailedCount === 0) return;
    try {
      await updateLibrary((currentTracks) =>
        currentTracks.map((track) => {
          if (!track.aiError) return track;
          const updatedTrack = { ...track };
          delete updatedTrack.aiError;
          delete updatedTrack.aiTags;
          delete updatedTrack.aiAnalyzedAt;
          delete updatedTrack.aiAnalysisVersion;
          return updatedTrack;
        }),
      );
      setNotice(
        `Retrying AI analysis for ${aiFailedCount} ${
          aiFailedCount === 1 ? 'song' : 'songs'
        }.`,
      );
    } catch (error) {
      setNotice(`Could not retry AI analysis: ${errorMessage(error)}`);
    }
  };

  const reanalyzeAllTracks = async () => {
    if (!aiEnabled || isAiAnalyzing || isAiReanalyzingAll || tracks.length === 0) return;
    setIsAiReanalyzingAll(true);
    setIsAiAnalyzing(true);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const tracksToReanalyze = await updateLibrary((currentTracks) =>
        currentTracks.map((track) => {
          const updatedTrack = { ...track };
          delete updatedTrack.aiError;
          delete updatedTrack.aiTags;
          delete updatedTrack.aiAnalyzedAt;
          delete updatedTrack.aiAnalysisVersion;
          return updatedTrack;
        }),
      );
      const result = await processPendingMusicAiTracks(tracksToReanalyze.length);
      await applyMusicAiResult(result);
      const { processedCount, failedCount } = result;
      const firstFailure = result.tracks.find((track) => track.aiError)?.aiError;
      setNotice(
        `AI analysis retriggered for ${processedCount} ${
          processedCount === 1 ? 'song' : 'songs'
        }${failedCount > 0 ? `; ${failedCount} could not be read${firstFailure ? `: ${firstFailure}` : ''}` : ''}.`,
      );
    } catch (error) {
      setNotice(`Could not reanalyze songs: ${errorMessage(error)}`);
    } finally {
      setIsAiAnalyzing(false);
      setIsAiReanalyzingAll(false);
    }
  };

  const importSongs = async () => {
    setIsImporting(true);
    setNotice('');
    const copiedFiles: File[] = [];
    const savedWebFiles: string[] = [];
    const createdWebUrls: string[] = [];

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      await importAudioFiles(
        result.assets.map(({ name, uri, file, mimeType }) => ({
          name,
          uri,
          file,
          mimeType,
        })),
        'files',
        { copiedFiles, savedWebFiles, createdWebUrls },
      );
    } catch (error) {
      let cleanupFailed = false;
      for (const id of savedWebFiles) {
        try {
          await removeWebAudio(id);
        } catch {
          cleanupFailed = true;
        }
      }
      createdWebUrls.forEach(revokeWebObjectUrl);
      for (const file of copiedFiles) {
        try {
          if (file.exists) file.delete();
        } catch {
          cleanupFailed = true;
        }
      }
      if (!isPickerCancelled(error)) {
        setNotice(
          cleanupFailed
            ? `Import failed and some copied files could not be cleaned up: ${errorMessage(error)}`
            : `Could not import songs: ${errorMessage(error)}`,
        );
      }
    } finally {
      setIsImporting(false);
    }
  };

  const importMusicFolder = async () => {
    setIsImporting(true);
    setNotice('');
    const copiedFiles: File[] = [];
    const savedWebFiles: string[] = [];
    const createdWebUrls: string[] = [];

    try {
      let assets: ImportAudioAsset[];
      if (Platform.OS === 'web') {
        const selectedAssets = await pickWebAudioFolder();
        if (!selectedAssets) return;
        assets = selectedAssets;
      } else {
        const selectedDirectory = await Directory.pickDirectoryAsync();
        const pendingDirectories = [selectedDirectory];
        assets = [];
        while (pendingDirectories.length > 0) {
          const directory = pendingDirectories.pop()!;
          for (const entry of directory.list()) {
            if (entry instanceof Directory) {
              pendingDirectories.push(entry);
            } else if (isAudioFileName(entry.name)) {
              assets.push({ name: entry.name, uri: entry.uri, sourceUri: entry.uri });
            }
          }
        }
      }

      await importAudioFiles(assets, 'folder', {
        copiedFiles,
        savedWebFiles,
        createdWebUrls,
      });
    } catch (error) {
      let cleanupFailed = false;
      for (const id of savedWebFiles) {
        try {
          await removeWebAudio(id);
        } catch {
          cleanupFailed = true;
        }
      }
      createdWebUrls.forEach(revokeWebObjectUrl);
      for (const file of copiedFiles) {
        try {
          if (file.exists) file.delete();
        } catch {
          cleanupFailed = true;
        }
      }
      if (!isPickerCancelled(error)) {
        setNotice(
          cleanupFailed
            ? `Folder import failed and some copied files could not be cleaned up: ${errorMessage(error)}`
            : `Could not import folder: ${errorMessage(error)}`,
        );
      }
    } finally {
      setIsImporting(false);
    }
  };

  const scanExistingMusicFolder = async () => {
    setIsScanningDropFolder(true);
    setNotice('');
    try {
      const selectedDirectory = await Directory.pickDirectoryAsync();
      const pendingDirectories = [selectedDirectory];
      const assets: ImportAudioAsset[] = [];
      const knownUris = new Set(ignoredDropSources);
      while (pendingDirectories.length > 0) {
        const directory = pendingDirectories.pop()!;
        for (const entry of directory.list()) {
          if (entry instanceof Directory) {
            pendingDirectories.push(entry);
          } else if (isAudioFileName(entry.name) && !knownUris.has(entry.uri)) {
            assets.push({
              name: entry.name,
              uri: entry.uri,
              sourceUri: entry.uri,
            });
            knownUris.add(entry.uri);
          }
        }
      }

      await importAudioFiles(
        assets,
        'folder',
        { copiedFiles: [], savedWebFiles: [], createdWebUrls: [] },
        { copyToAppStorage: false },
      );
    } catch (error) {
      if (!isPickerCancelled(error)) {
        setNotice(`Could not scan existing music folder: ${errorMessage(error)}`);
      }
    } finally {
      setIsScanningDropFolder(false);
    }
  };

  const chooseDropFolder = async () => {
    try {
      const directory = await Directory.pickDirectoryAsync(dropFolderUri ?? undefined);
      await AsyncStorage.setItem(DROP_FOLDER_KEY, directory.uri);
      setDropFolderUri(directory.uri);
      setNotice('Music folder connected. New songs copied there will be added when WaveDeck opens.');
    } catch (error) {
      if (!isPickerCancelled(error)) {
        setNotice(`Could not connect music folder: ${errorMessage(error)}`);
      }
    }
  };

  useEffect(() => {
    if (
      Platform.OS !== 'android' ||
      !dropFolderReady ||
      !dropFolderUri ||
      isLoading
    ) return;
    let watcher: { remove: () => void } | null = null;
    try {
      watcher = new Directory(dropFolderUri).watch(
        () => {
          if (!isScanningDropFolder) {
            setDropFolderScanRequest((request) => request + 1);
          }
        },
        { debounce: 1_500 },
      );
    } catch {
      watcher = null;
    }
    const interval = setInterval(() => {
      if (!isScanningDropFolder) {
        setDropFolderScanRequest((request) => request + 1);
      }
    }, 5 * 60_000);
    return () => {
      clearInterval(interval);
      watcher?.remove();
    };
  }, [dropFolderReady, dropFolderUri, isLoading, isScanningDropFolder]);

  useEffect(() => {
    if (Platform.OS === 'web' || isLoading || !dropFolderReady) return;

    const isManualScan = dropFolderScanRequest > handledDropFolderScanRequest.current;
    if (isManualScan) {
      handledDropFolderScanRequest.current = dropFolderScanRequest;
      setDropFolderScanProgress({ phase: 'scanning', found: 0, processed: 0 });
    }

    let active = true;
    const scanDropFolder = async () => {
      setIsScanningDropFolder(true);
      try {
        const root = Platform.OS === 'ios'
          ? new Directory(Paths.document)
          : dropFolderUri
            ? new Directory(dropFolderUri)
            : null;
        if (!root) return;

        const pendingDirectories = [root];
        const knownSourceUris = new Set(
          tracksRef.current.flatMap(
            (track) => [track.sourceUri, track.uri].filter(Boolean) as string[],
          ),
        );
        const ignoredSources = new Set(ignoredDropSources);
        let importedCount = 0;
        let failedCount = 0;
        let firstImportError = '';
        while (pendingDirectories.length > 0) {
          if (!active) return;
          const directory = pendingDirectories.pop()!;
          for (const entry of directory.list()) {
            if (entry instanceof Directory) {
              if (
                Platform.OS === 'ios' &&
                directory.uri === root.uri &&
                [MUSIC_FOLDER, ARTWORK_FOLDER].includes(entry.name)
              ) {
                continue;
              }
              pendingDirectories.push(entry);
            } else if (isAudioFileName(entry.name)) {
              if (
                knownSourceUris.has(entry.uri) ||
                ignoredSources.has(entry.uri)
              ) {
                continue;
              }
              knownSourceUris.add(entry.uri);
              if (isManualScan) {
                setDropFolderScanProgress((progress) =>
                  progress
                    ? { ...progress, found: progress.found + 1 }
                    : progress,
                );
              }

              const cleanup = {
                copiedFiles: [] as File[],
                savedWebFiles: [] as string[],
                createdWebUrls: [] as string[],
              };
              try {
                const result = await importAudioFiles(
                  [{
                    name: entry.name,
                    uri: entry.uri,
                    sourceUri: entry.uri,
                  }],
                  'folder',
                  cleanup,
                  {
                    showNotice: false,
                    onProgress: () => {
                      if (isManualScan) {
                        setDropFolderScanProgress((progress) =>
                          progress
                            ? {
                                ...progress,
                                phase: 'importing',
                                processed: progress.processed + 1,
                              }
                            : progress,
                        );
                      }
                    },
                  },
                );
                importedCount += result.importedCount;
                failedCount += result.failedCount;
              } catch (error) {
                failedCount += 1;
                firstImportError ||= `${entry.name}: ${errorMessage(error)}`;
                for (const file of cleanup.copiedFiles) {
                  if (file.exists) file.delete();
                }
                if (isManualScan) {
                  setDropFolderScanProgress((progress) =>
                    progress
                      ? {
                          ...progress,
                          phase: 'importing',
                          processed: progress.processed + 1,
                        }
                      : progress,
                  );
                }
                if (!active) return;
              }
            }
          }
        }

        if (active && (importedCount > 0 || failedCount > 0)) {
          setNotice(
            [
              isManualScan ? 'Folder scan complete.' : '',
              importedCount > 0
                ? `${importedCount} new ${
                    importedCount === 1 ? 'song was' : 'songs were'
                  } added from the connected folder.`
                : '',
              failedCount > 0
                ? `${failedCount} ${
                    failedCount === 1 ? 'file could' : 'files could'
                  } not be added${firstImportError ? ` (${firstImportError})` : ''}.`
                : '',
            ]
              .filter(Boolean)
              .join(' '),
          );
        } else if (active && isManualScan) {
          setNotice('Folder scan complete. No new audio files were found.');
        }
      } catch (error) {
        if (active) {
          setNotice(`Could not scan music drop folder: ${errorMessage(error)}`);
        }
      } finally {
        if (active) {
          setIsScanningDropFolder(false);
          if (isManualScan) setDropFolderScanProgress(null);
        }
      }
    };

    void scanDropFolder();
    return () => {
      active = false;
    };
  }, [
    dropFolderReady,
    dropFolderScanRequest,
    dropFolderUri,
    ignoredDropSources,
    importAudioFiles,
    isLoading,
  ]);

  const changeTrackArtwork = async (track: Track) => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'image/*',
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;

      let customArtworkUri: string;
      if (Platform.OS === 'web') {
        if (!asset.file) throw new Error('The selected artwork file is unavailable.');
        await saveWebCustomArtwork(track.id, asset.file);
        customArtworkUri = makeWebObjectUrl(asset.file);
      } else {
        if (!asset.uri) throw new Error('The selected artwork file is unavailable.');
        const extension = asset.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'jpg';
        const artworkDirectory = new Directory(Paths.document, ARTWORK_FOLDER);
        artworkDirectory.create({ intermediates: true, idempotent: true });
        const destination = new File(
          artworkDirectory,
          `${track.id}-custom-${Date.now()}.${extension}`,
        );
        await new File(asset.uri).copy(destination);
        if (!destination.exists) throw new Error('The artwork file could not be saved.');
        customArtworkUri = destination.uri;
      }

      try {
        await updateLibrary((currentTracks) =>
          currentTracks.map((item) =>
            item.id === track.id
              ? { ...item, customArtworkUri }
              : item,
          ),
        );
      } catch (error) {
        if (Platform.OS === 'web') await removeWebCustomArtwork(track.id);
        else if (customArtworkUri) {
          const newFile = new File(customArtworkUri);
          if (newFile.exists) newFile.delete();
        }
        throw error;
      }
      if (Platform.OS !== 'web' && track.customArtworkUri) {
        const previousFile = new File(track.customArtworkUri);
        if (previousFile.exists && previousFile.uri !== customArtworkUri) previousFile.delete();
      }
      setNotice(`Artwork updated for “${track.title}”.`);
    } catch (error) {
      setNotice(`Could not update artwork: ${errorMessage(error)}`);
    }
  };

  const clearTrackArtwork = async (track: Track) => {
    try {
      let previousWebArtwork: Blob | undefined;
      if (track.customArtworkUri && Platform.OS === 'web') {
        previousWebArtwork = await loadWebCustomArtwork(track.id);
        await removeWebCustomArtwork(track.id);
      }
      try {
        await updateLibrary((currentTracks) =>
          currentTracks.map((item) =>
            item.id === track.id
              ? { ...item, customArtworkUri: undefined }
              : item,
          ),
        );
      } catch (error) {
        if (previousWebArtwork) {
          await saveWebCustomArtwork(track.id, previousWebArtwork);
        }
        throw error;
      }
      if (track.customArtworkUri) {
        if (Platform.OS === 'web') {
          revokeWebObjectUrl(track.customArtworkUri);
        } else {
          const file = new File(track.customArtworkUri);
          if (file.exists) file.delete();
        }
      }
      setNotice(`Custom artwork cleared for “${track.title}”.`);
    } catch (error) {
      setNotice(`Could not clear artwork: ${errorMessage(error)}`);
    }
  };

  const removeTrack = (track: Track) => {
    const removeFromLibrary = () => {
      void (async () => {
        let playlistCleanupWarning: string | null = null;
        try {
          if (track.sourceUri) {
            const ignoredSources = [...new Set([...ignoredDropSources, track.sourceUri])];
            await AsyncStorage.setItem(
              IGNORED_DROP_SOURCES_KEY,
              JSON.stringify(ignoredSources),
            );
            setIgnoredDropSources(ignoredSources);
          }
          await updateLibrary((currentTracks) =>
            currentTracks.filter((item) => item.id !== track.id),
          );
          try {
            await updatePlaylists((currentPlaylists) => {
              const updatedPlaylists = currentPlaylists.map((playlist) => ({
                ...playlist,
                trackIds: playlist.trackIds.filter((id) => id !== track.id),
              }));
              return updatedPlaylists.some((playlist, index) =>
                playlist.trackIds.length !== currentPlaylists[index].trackIds.length,
              )
                ? updatedPlaylists
                : currentPlaylists;
            });
          } catch (error) {
            playlistCleanupWarning =
              `Song removed, but playlist membership could not be updated: ${errorMessage(error)}`;
          }
          if (currentTrack?.id === track.id) {
            audioRef.current?.pause();
            currentTrackIdRef.current = null;
            setCurrentTrack(null);
            setPlayback({ currentTime: 0, duration: 0, playing: false });
            void PlaybackNotificationManager.hide().catch((error: unknown) => {
              setNotice(`Could not close playback controls: ${errorMessage(error)}`);
            });
          }
          const nextQueue = playbackQueueRef.current.filter((item) => item.id !== track.id);
          playbackQueueRef.current = nextQueue;
          setPlaybackQueue(nextQueue);
          try {
            if (Platform.OS === 'web') {
              await removeWebAudio(track.id);
              revokeWebObjectUrl(track.uri);
              if (track.artworkUri) revokeWebObjectUrl(track.artworkUri);
              if (track.customArtworkUri) revokeWebObjectUrl(track.customArtworkUri);
            } else {
              if (track.uri !== track.sourceUri) {
                const file = new File(track.uri);
                if (file.exists) file.delete();
              }
              if (track.artworkUri) {
                const artworkFile = new File(track.artworkUri);
                if (artworkFile.exists) artworkFile.delete();
              }
              if (track.customArtworkUri) {
                const customArtworkFile = new File(track.customArtworkUri);
                if (customArtworkFile.exists) customArtworkFile.delete();
              }
            }
          } catch (error) {
            setNotice(`Song removed, but its local file could not be deleted: ${errorMessage(error)}`);
            return;
          }
          setNotice(playlistCleanupWarning ?? 'Song removed from your offline library.');
        } catch (error) {
          setNotice(`Could not remove this song: ${errorMessage(error)}`);
        }
      })();
    };

    if (Platform.OS === 'web') {
      if (globalThis.confirm(`${track.title} will be removed from WaveDeck.`)) {
        removeFromLibrary();
      }
      return;
    }

    Alert.alert('Remove this song?', `${track.title} will be removed from WaveDeck.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: removeFromLibrary },
    ]);
  };

  const analyticsTracks = useMemo(() => {
    const cutoff =
      analyticsRange === 'week'
        ? epochTime() - 7 * 24 * 60 * 60_000
        : analyticsRange === 'month'
          ? epochTime() - 30 * 24 * 60 * 60_000
          : 0;
    return tracks.filter((track) =>
      cutoff === 0 || (track.lastPlayedAt ?? 0) >= cutoff,
    );
  }, [analyticsRange, tracks]);

  const dailyListeningHistory = useMemo(() => {
    const buckets = new Map<string, number>();
    for (const track of analyticsTracks) {
      for (const [day, seconds] of Object.entries(track.dailyListening ?? {})) {
        buckets.set(day, (buckets.get(day) ?? 0) + seconds);
      }
    }
    return [...buckets.entries()]
      .sort(([first], [second]) => first.localeCompare(second))
      .slice(-30);
  }, [analyticsTracks]);

  const listeningHistorySummary = useMemo(() => {
    const now = epochTime();
    const totals = { week: 0, month: 0 };
    for (const [day, seconds] of dailyListeningHistory) {
      const timestamp = Date.parse(`${day}T00:00:00Z`);
      if (!Number.isFinite(timestamp)) continue;
      if (timestamp >= now - 7 * 24 * 60 * 60_000) totals.week += seconds;
      if (timestamp >= now - 30 * 24 * 60 * 60_000) totals.month += seconds;
    }
    return totals;
  }, [dailyListeningHistory]);

  const exportAnalytics = async () => {
    const analytics = {
      range: analyticsRange,
      listeningSeconds: analyticsTracks.reduce(
        (total, track) => total + (track.listeningSeconds ?? 0),
        0,
      ),
      playCount: analyticsTracks.reduce(
        (total, track) => total + (track.playCount ?? 0),
        0,
      ),
      tracks: analyticsTracks.map((track) => ({
        id: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        playCount: track.playCount ?? 0,
        listeningSeconds: track.listeningSeconds ?? 0,
        dailyListening: track.dailyListening ?? {},
        lastPlayedAt: track.lastPlayedAt,
        firstPlayedAt: track.firstPlayedAt,
        completedCount: track.completedCount ?? 0,
        skippedCount: track.skippedCount ?? 0,
      })),
    };
    const content = JSON.stringify(analytics, null, 2);
    try {
      if (Platform.OS === 'web') {
        const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `wavedeck-analytics-${analyticsRange}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
      } else {
        const file = new File(Paths.cache, `wavedeck-analytics-${analyticsRange}.json`);
        file.create({ overwrite: true, intermediates: true });
        await file.write(content);
        await File.preview(file);
      }
      setNotice('Listening analytics exported.');
    } catch (error) {
      setNotice(`Could not export analytics: ${errorMessage(error)}`);
    }
  };

  const resetAnalytics = () => {
    const reset = () => {
      void updateLibrary((currentTracks) =>
        currentTracks.map((track) => ({
          ...track,
          playCount: 0,
          listeningSeconds: 0,
          dailyListening: {},
          lastPlayedAt: undefined,
          firstPlayedAt: undefined,
          completedCount: 0,
          skippedCount: 0,
        })),
      ).then(() => setNotice('Listening analytics reset.'))
        .catch((error: unknown) => {
          setNotice(`Could not reset analytics: ${errorMessage(error)}`);
        });
    };
    if (Platform.OS === 'web') {
      if (globalThis.confirm('Reset all listening statistics?')) reset();
      return;
    }
    Alert.alert(
      'Reset listening statistics?',
      'This clears play counts, listening time, and last-played history on this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: reset },
      ],
    );
  };

  const exportM3u8 = async (playlist?: Playlist) => {
    const exportedPlaylist = playlist ?? {
      id: 'library',
      name: 'WaveDeck Library',
      trackIds: tracks.map((track) => track.id),
      createdAt: monotonicWallTime(),
      updatedAt: monotonicWallTime(),
    };
    const lines = [
      '#EXTM3U',
      `#PLAYLIST:${exportedPlaylist.name}`,
      ...exportedPlaylist.trackIds
        .map((id) => tracks.find((track) => track.id === id))
        .filter((track): track is Track => Boolean(track))
        .flatMap((track) => [
          `#EXTINF:${Math.max(0, Math.round(track.duration ?? 0))},${track.artist} - ${track.title}`,
          track.sourceUri ?? track.uri,
        ]),
    ];
    const content = `${lines.join('\n')}\n`;
    try {
      if (Platform.OS === 'web') {
        const blob = new Blob([content], { type: 'audio/x-mpegurl;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${exportedPlaylist.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'playlist'}.m3u8`;
        anchor.click();
        URL.revokeObjectURL(url);
      } else {
        const file = new File(Paths.cache, `${exportedPlaylist.name.replace(/[^a-z0-9]+/gi, '-') || 'playlist'}.m3u8`);
        file.create({ overwrite: true, intermediates: true });
        await file.write(content);
        await File.preview(file);
      }
      setNotice(`Playlist exported: ${exportedPlaylist.name}`);
    } catch (error) {
      setNotice(`Could not export playlist: ${errorMessage(error)}`);
    }
  };

  const importM3u8 = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/x-mpegurl', 'application/vnd.apple.mpegurl', 'text/plain', '*/*'],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) return;
      const content = Platform.OS === 'web'
        ? asset.file ? await asset.file.text() : ''
        : await new File(asset.uri).text();
      if (!content) throw new Error('The playlist file is empty.');
      const playlistNameLine = content
        .split(/\r?\n/)
        .find((line) => line.startsWith('#PLAYLIST:'));
      const importedName = playlistNameLine?.replace('#PLAYLIST:', '').trim() || 'Imported playlist';
      const entries = content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
      const matchedIds: string[] = [];
      const missing: string[] = [];
      const duplicates: string[] = [];
      const unsupported: string[] = [];
      for (const entry of entries) {
        const normalizedEntry = entry.toLocaleLowerCase();
        const match = tracks.find((track) =>
          track.sourceUri?.toLocaleLowerCase() === normalizedEntry ||
          track.uri.toLocaleLowerCase() === normalizedEntry ||
          track.fileName.toLocaleLowerCase() === normalizedEntry ||
          track.fileName.toLocaleLowerCase().includes(normalizedEntry.split('/').pop() ?? ''),
        );
        if (match) {
          if (matchedIds.includes(match.id)) {
            duplicates.push(entry);
          } else if (match.unavailable === true) {
            unsupported.push(entry);
          } else {
            matchedIds.push(match.id);
          }
        } else {
          missing.push(entry);
        }
      }
      if (matchedIds.length === 0) {
        setNotice(`No library tracks matched this playlist. ${missing.length} entries were missing.`);
        return;
      }
      let finalName = importedName;
      let suffix = 2;
      while (playlistsRef.current.some((playlist) =>
        playlist.name.toLocaleLowerCase() === finalName.toLocaleLowerCase(),
      )) {
        finalName = `${importedName} (${suffix})`;
        suffix += 1;
      }
      await updatePlaylists((currentPlaylists) => [
        ...currentPlaylists,
        {
          id: `playlist-m3u-${Date.now()}`,
          name: finalName,
          trackIds: matchedIds,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ]);
      setNotice(
        `Imported ${matchedIds.length} track${matchedIds.length === 1 ? '' : 's'}${missing.length ? `; ${missing.length} missing` : ''}${duplicates.length ? `; ${duplicates.length} duplicate` : ''}${unsupported.length ? `; ${unsupported.length} unavailable/unsupported` : ''}.`,
      );
    } catch (error) {
      setNotice(`Could not import playlist: ${errorMessage(error)}`);
    }
  };

  const findDuplicateGroups = () => {
    const normalized = (value: string) =>
      value.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
    const groups = new Map<string, Track[]>();
    for (const track of tracks) {
      const key = track.sourceUri
        ? `uri:${normalized(track.sourceUri)}`
        : `tag:${normalized(track.title)}:${normalized(track.artist)}:${track.duration ?? 0}`;
      const group = groups.get(key) ?? [];
      group.push(track);
      groups.set(key, group);
    }
    return [...groups.values()].filter((group) => group.length > 1);
  };

  const openDuplicateReview = () => {
    const groups = findDuplicateGroups();
    if (groups.length === 0) {
      setNotice('No duplicate tracks found.');
      return;
    }
    setDuplicateReviewGroups(groups);
  };

  const keepDuplicateTrack = (keeper: Track, group: Track[]) => {
    setDuplicateReviewGroups((groups) =>
      groups.map((item) =>
        item === group
          ? item.map((track) => track)
          : item,
      ),
    );
    void (async () => {
      const duplicateIds = new Set(
        group.filter((track) => track.id !== keeper.id).map((track) => track.id),
      );
      if (duplicateIds.size === 0) return;
      await updateLibrary((currentTracks) =>
        currentTracks
          .map((track) => {
            if (track.id !== keeper.id) return track;
            const duplicates = currentTracks.filter((item) => duplicateIds.has(item.id));
            return {
              ...track,
              playCount: (track.playCount ?? 0) +
                duplicates.reduce((total, item) => total + (item.playCount ?? 0), 0),
              listeningSeconds: (track.listeningSeconds ?? 0) +
                duplicates.reduce((total, item) => total + (item.listeningSeconds ?? 0), 0),
              completedCount: (track.completedCount ?? 0) +
                duplicates.reduce((total, item) => total + (item.completedCount ?? 0), 0),
              skippedCount: (track.skippedCount ?? 0) +
                duplicates.reduce((total, item) => total + (item.skippedCount ?? 0), 0),
            };
          })
          .filter((track) => !duplicateIds.has(track.id)),
      );
      await updatePlaylists((currentPlaylists) =>
        currentPlaylists.map((playlist) => ({
          ...playlist,
          trackIds: [...new Set(
            playlist.trackIds.map((id) =>
              duplicateIds.has(id) ? keeper.id : id,
            ),
          )],
          updatedAt: Date.now(),
        })),
      );
      setDuplicateReviewGroups((groups) =>
        groups.filter((item) => item !== group),
      );
      setNotice(`Kept “${keeper.title}” and removed duplicate entries.`);
    })().catch((error: unknown) => {
      setNotice(`Could not resolve duplicate group: ${errorMessage(error)}`);
    });
  };

  const openMetadataEditor = (track: Track) => {
    setMetadataEditorTrack(track);
    setMetadataEditorFields({
      title: track.title,
      artist: track.artist,
      album: track.album ?? '',
      albumArtist: track.albumArtist ?? '',
      composer: track.composer ?? '',
      genre: track.genre ?? '',
      year: track.year ?? '',
      bpm: track.bpm?.toString() ?? '',
      trackNumber: track.trackNumber?.toString() ?? '',
      discNumber: track.discNumber?.toString() ?? '',
      comments: track.comments ?? '',
    });
    setIsMetadataEditorOpen(true);
  };

  const saveMetadataEditor = async () => {
    if (!metadataEditorTrack) return;
    const title = metadataEditorFields.title.trim();
    const artist = metadataEditorFields.artist.trim();
    if (!title || !artist) {
      setNotice('Track title and artist are required.');
      return;
    }
    const year = metadataEditorFields.year.trim();
    if (year && !/^(19|20)\d{2}$/.test(year)) {
      setNotice('Year must be a four-digit year from 1900 onward.');
      return;
    }
    const numericField = (value: string, label: string, max: number) => {
      if (!value) return undefined;
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
        throw new Error(`${label} must be a whole number from 1 to ${max}.`);
      }
      return parsed;
    };
    let bpm: number | undefined;
    let trackNumber: number | undefined;
    let discNumber: number | undefined;
    try {
      bpm = numericField(metadataEditorFields.bpm, 'BPM', 300);
      trackNumber = numericField(metadataEditorFields.trackNumber, 'Track number', 999);
      discNumber = numericField(metadataEditorFields.discNumber, 'Disc number', 99);
    } catch (error) {
      setNotice(errorMessage(error));
      return;
    }
    try {
      await updateLibrary((currentTracks) =>
        currentTracks.map((track) =>
          track.id === metadataEditorTrack.id
            ? {
                ...track,
                title,
                artist,
                album: metadataEditorFields.album.trim() || undefined,
                albumArtist: metadataEditorFields.albumArtist.trim() || undefined,
                composer: metadataEditorFields.composer.trim() || undefined,
                genre: metadataEditorFields.genre.trim() || undefined,
                year: year || undefined,
                bpm,
                trackNumber,
                discNumber,
                comments: metadataEditorFields.comments.trim() || undefined,
                metadataOverrides: {
                  title,
                  artist,
                  album: metadataEditorFields.album.trim() || undefined,
                  albumArtist: metadataEditorFields.albumArtist.trim() || undefined,
                  composer: metadataEditorFields.composer.trim() || undefined,
                  genre: metadataEditorFields.genre.trim() || undefined,
                  year: year || undefined,
                  bpm,
                  trackNumber,
                  discNumber,
                  comments: metadataEditorFields.comments.trim() || undefined,
                },
                metadataLoaded: true,
                metadataVersion: TRACK_METADATA_VERSION,
              }
            : track,
        ),
      );
      setIsMetadataEditorOpen(false);
      setMetadataEditorTrack(null);
      setNotice('Track metadata updated.');
    } catch (error) {
      setNotice(`Could not update track metadata: ${errorMessage(error)}`);
    }
  };

  const openPlaylistEditor = (playlist?: Playlist, trackId?: string) => {
    setPlaylistEditorId(playlist?.id ?? null);
    setPlaylistEditorTrackId(trackId ?? null);
    setPlaylistName(playlist?.name ?? '');
    setPlaylistFormError('');
    setPlaylistTrack(null);
    setIsPlaylistEditorOpen(true);
  };

  const savePlaylistEditor = async () => {
    const name = playlistName.trim();
    if (!name) {
      setPlaylistFormError('Enter a name for this playlist.');
      return;
    }
    if (
      playlistsRef.current.some(
        (playlist) =>
          playlist.id !== playlistEditorId &&
          playlist.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
      )
    ) {
      setPlaylistFormError('A playlist with that name already exists.');
      return;
    }

    const now = Date.now();
    let isNewPlaylist = false;

    try {
      await updatePlaylists((currentPlaylists) => {
        if (
          currentPlaylists.some(
            (playlist) =>
              playlist.id !== playlistEditorId &&
              playlist.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
          )
        ) {
          throw new Error('A playlist with that name already exists.');
        }
        const editingPlaylist = currentPlaylists.find(
          (playlist) => playlist.id === playlistEditorId,
        );
        isNewPlaylist = !editingPlaylist;
        const updatedPlaylist: Playlist = editingPlaylist
          ? { ...editingPlaylist, name, updatedAt: now }
          : {
              id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
              name,
              trackIds: playlistEditorTrackId ? [playlistEditorTrackId] : [],
              createdAt: now,
              updatedAt: now,
            };
        return editingPlaylist
          ? currentPlaylists.map((playlist) =>
              playlist.id === editingPlaylist.id ? updatedPlaylist : playlist,
            )
          : [...currentPlaylists, updatedPlaylist];
      });
      setIsPlaylistEditorOpen(false);
      setPlaylistEditorId(null);
      setPlaylistEditorTrackId(null);
      setPlaylistName('');
      setPlaylistFormError('');
      if (isNewPlaylist) setNotice(`Playlist “${name}” created.`);
    } catch (error) {
      const message = errorMessage(error);
      setPlaylistFormError(
        message === 'A playlist with that name already exists.'
          ? message
          : `Could not save playlist: ${message}`,
      );
    }
  };

  const togglePlaylistTrack = async (
    playlist: Playlist,
    track: Track,
    updatedAt: number,
  ) => {
    try {
      await updatePlaylists((currentPlaylists) => {
        const currentPlaylist = currentPlaylists.find((item) => item.id === playlist.id);
        if (!currentPlaylist) return currentPlaylists;
        const hasTrack = currentPlaylist.trackIds.includes(track.id);
        const updatedPlaylist: Playlist = {
          ...currentPlaylist,
          trackIds: hasTrack
            ? currentPlaylist.trackIds.filter((id) => id !== track.id)
            : [...currentPlaylist.trackIds, track.id],
          updatedAt,
        };
        return currentPlaylists.map((item) =>
          item.id === playlist.id ? updatedPlaylist : item,
        );
      });
    } catch (error) {
      setNotice(`Could not update playlist: ${errorMessage(error)}`);
    }
  };

  const deletePlaylist = (playlist: Playlist) => {
    const confirmDelete = () => {
      void (async () => {
        try {
          await updatePlaylists((currentPlaylists) =>
            currentPlaylists.filter((item) => item.id !== playlist.id),
          );
          if (selectedPlaylistId === playlist.id) setSelectedPlaylistId(null);
          setNotice(`Playlist “${playlist.name}” deleted.`);
        } catch (error) {
          setNotice(`Could not delete playlist: ${errorMessage(error)}`);
        }
      })();
    };
    const message = `Delete “${playlist.name}”? Your songs will remain in the library.`;
    if (Platform.OS === 'web') {
      if (globalThis.confirm(message)) confirmDelete();
      return;
    }
    Alert.alert('Delete playlist?', message, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: confirmDelete },
    ]);
  };

  const renderTrack = ({ item, index }: { item: Track; index: number }) => {
    const isCurrent = currentTrack?.id === item.id;
    const unavailable = item.unavailable === true;
    const unavailableLabel =
      item.unavailableReason === 'permission'
        ? 'FOLDER ACCESS LOST'
        : item.unavailableReason === 'unsupported'
          ? 'UNSUPPORTED FORMAT'
          : unavailable
            ? 'FILE UNAVAILABLE'
            : 'LOCAL';

    return (
      <GlassSurface
        light={isLightTheme}
        contentStyle={styles.trackRow}
        intensity={25}
        style={styles.trackCard}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            unavailable
              ? `${item.title} is unavailable: ${unavailableLabel}`
              : `Play ${item.title} by ${item.artist}`
          }
          accessibilityState={{ disabled: unavailable }}
          disabled={unavailable}
          onPress={() => {
            if (!unavailable) playTrack(item, sortedTracks);
          }}
          style={styles.trackMain}
        >
          <Text style={styles.trackNumber}>
            {isCurrent && playback.playing ? '♫' : String(index + 1).padStart(2, '0')}
          </Text>
          <Artwork seed={item.id} size={48}           uri={getTrackArtworkUri(item)} styles={styles} />
          <View style={styles.trackInfo}>
            <Text numberOfLines={1} style={[styles.trackTitle, isCurrent && styles.activeTrackTitle]}>
              {item.title}
            </Text>
            <Text numberOfLines={1} style={styles.trackArtist}>
              {item.artist}
            </Text>
          </View>
          <Text style={styles.trackTag}>{unavailableLabel}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`More options for ${item.title}`}
          onPress={() => setTrackOptionsTrack(item)}
          hitSlop={8}
          style={styles.trackOptionsButton}
        >
          <View style={styles.trackOptionsIcon}>
            {[0, 1, 2].map((dot) => (
              <View key={dot} style={styles.trackOptionsDot} />
            ))}
          </View>
        </Pressable>
      </GlassSurface>
    );
  };

  const renderGroup = (group: LibraryGroup) => {
    return (
      <GlassSurface
        light={isLightTheme}
        contentStyle={styles.trackRow}
        intensity={25}
        style={styles.trackCard}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${group.title}, ${group.count} songs`}
          onPress={() => setSelectedGroup(group)}
          style={styles.trackMain}
        >
          <Artwork seed={group.id} size={48} uri={group.artworkUri} styles={styles} />
          <View style={styles.trackInfo}>
            <Text numberOfLines={1} style={styles.trackTitle}>{group.title}</Text>
            <Text numberOfLines={1} style={styles.trackArtist}>
              {group.subtitle || `${group.count} ${group.count === 1 ? 'song' : 'songs'}`}
            </Text>
          </View>
          <Text style={styles.groupArrow}>›</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add ${group.title} songs to playback queue`}
          onPress={() => addTracksToQueue(group.tracks, group.title)}
          hitSlop={8}
          style={styles.groupQueueButton}
        >
          <Text style={styles.queueAddGlyph}>＋</Text>
        </Pressable>
        <Text style={styles.groupCount}>{group.count}</Text>
      </GlassSurface>
    );
  };

  const renderPlaylist = (playlist: Playlist) => {
    const playlistTracks = playlist.trackIds
      .map((id) => tracksById.get(id))
      .filter((track): track is Track => track !== undefined);
    return (
      <GlassSurface light={isLightTheme} contentStyle={styles.trackRow} intensity={25} style={styles.trackCard}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open playlist ${playlist.name}, ${playlistTracks.length} songs`}
          onPress={() => {
            setSelectedPlaylistId(playlist.id);
            setSelectedGroup(null);
          }}
          style={styles.trackMain}
        >
          <Artwork
            seed={playlist.id}
            size={48}
            uri={(() => {
              const track = playlistTracks.find((item) => getTrackArtworkUri(item));
              return track ? getTrackArtworkUri(track) : undefined;
            })()}
            styles={styles}
          />
          <View style={styles.trackInfo}>
            <Text numberOfLines={1} style={styles.trackTitle}>{playlist.name}</Text>
            <Text numberOfLines={1} style={styles.trackArtist}>
              {playlist.generatedByAi ? 'AI-generated · ' : ''}
              {playlistTracks.length} {playlistTracks.length === 1 ? 'song' : 'songs'}
            </Text>
          </View>
          <Text style={styles.groupArrow}>›</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Export playlist ${playlist.name} as M3U8`}
          onPress={() => void exportM3u8(playlist)}
          hitSlop={8}
          style={styles.playlistManageButton}
        >
          <Text style={styles.playlistManageText}>↓</Text>
        </Pressable>
        {!playlist.generatedByAi && (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Rename playlist ${playlist.name}`}
              onPress={() => openPlaylistEditor(playlist)}
              hitSlop={8}
              style={styles.playlistManageButton}
            >
              <Text style={styles.playlistManageText}>✎</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Delete playlist ${playlist.name}`}
              onPress={() => deletePlaylist(playlist)}
              hitSlop={8}
              style={styles.removeButton}
            >
              <Text style={styles.removeButtonText}>×</Text>
            </Pressable>
          </>
        )}
      </GlassSurface>
    );
  };

  const activeModeLabel =
    selectedPlaylist?.name ??
    BROWSE_MODES.find((mode) => mode.id === browseMode)?.label ??
    'Songs';
  const activeBrowseMode =
    BROWSE_MODES.find((mode) => mode.id === browseMode) ?? BROWSE_MODES[0];
  const isBrowseSelected =
    !isIptvTab && !isSettingsOpen && browseMode !== 'playlists';
  const isPlaylistsSelected =
    !isIptvTab && !isSettingsOpen && browseMode === 'playlists';
  const currentCount = listingPlaylists
    ? visiblePlaylists.length
    : listingGroups
      ? groupedLibrary.length
      : tracksForList.length;
  const fixedHistoryView = browseMode === 'recent' || browseMode === 'mostPlayed';
  const knownSortFields = new Set([
    'Title',
    'Artist',
    'Album',
    'Album artist',
    'Composer',
    'Genre',
    'Date',
    'Track',
    'Disc',
    'BPM',
  ]);
  const availableSortOptions = [
    ...SORT_OPTIONS,
    ...[...new Set(tracks.flatMap((track) => Object.keys(track.metadata ?? {})))]
      .filter((field) => !knownSortFields.has(field))
      .sort(compareMetadataValues)
      .map((field) => ({
        id: `metadata:${field}` as const,
        label: field,
      })),
  ];
  const sortOptionsForView = listingPlaylists
    ? SORT_OPTIONS.filter(
        (option) => option.id === 'name' || option.id === 'dateAdded',
      )
    : availableSortOptions;

  const listHeader = (
    <View>
      <View style={styles.topBar}>
        <View style={styles.brandLockup}>
          <View style={styles.brandIcon}>
            <Text style={styles.brandIconText}>♫</Text>
          </View>
          <Text style={styles.brandName}>WAVEDECK</Text>
        </View>
      </View>

      <View style={styles.libraryHeading}>
        <View>
          {(selectedGroup || selectedPlaylist) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Back to ${
                browseMode === 'playlists' ? 'playlists' : activeModeLabel.toLowerCase()
              }`}
              onPress={() => {
                setSelectedGroup(null);
                setSelectedPlaylistId(null);
              }}
              style={styles.groupBack}
            >
              <Text style={styles.groupBackText}>
                ‹ {(browseMode === 'playlists' ? 'PLAYLISTS' : activeModeLabel).toUpperCase()}
              </Text>
            </Pressable>
          )}
          <Text style={styles.eyebrow}>YOUR COLLECTION</Text>
          <Text style={styles.sectionTitle}>
            {selectedGroup?.title ??
              selectedPlaylist?.name ??
              (browseMode === 'songs' ? 'All songs' : activeModeLabel)}
          </Text>
        </View>
        <View style={styles.libraryHeadingActions}>
          {browseMode === 'playlists' && !selectedPlaylist && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !playlistsReady }}
              disabled={!playlistsReady}
              onPress={() => openPlaylistEditor()}
              style={styles.newPlaylistButton}
            >
              <Text style={styles.newPlaylistButtonText}>＋ NEW</Text>
            </Pressable>
          )}
          {(browseMode === 'songs' || selectedPlaylist !== null) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Shuffle ${selectedPlaylist?.name ?? 'songs'}`}
              accessibilityState={{ disabled: sortedTracks.length === 0 }}
              disabled={sortedTracks.length === 0}
              onPress={() => startShuffle(sortedTracks)}
              style={[
                styles.shuffleButton,
                sortedTracks.length === 0 && styles.buttonDisabled,
              ]}
            >
              <Text style={styles.shuffleButtonText}>⤨ SHUFFLE</Text>
            </Pressable>
          )}
          <View style={styles.songCount}>
            <Text style={styles.songCountNumber}>{currentCount}</Text>
            <Text style={styles.songCountLabel}>
              {listingPlaylists ? 'PLAYLISTS' : listingGroups ? 'GROUPS' : 'TRACKS'}
            </Text>
          </View>
        </View>
      </View>

      {!fixedHistoryView &&
        (tracks.length > 0 || (listingPlaylists && playlists.length > 0)) && (
        <View style={styles.sortRow}>
          <Text style={styles.sortLabel}>SORT BY</Text>
          <ScrollView
            contentContainerStyle={styles.sortOptions}
            horizontal
            style={styles.sortOptionsScroller}
            showsHorizontalScrollIndicator={false}
          >
            {sortOptionsForView.map((option) => {
              const selected = sortMode === option.id;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${option.label}`}
                  accessibilityState={{ selected }}
                  key={option.id}
                  onPress={() => setSortMode(option.id)}
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.sortChip,
                    selected && styles.sortChipSelected,
                    pressed && styles.sortChipPressed,
                  ]}
                >
                  <Text style={[styles.sortChipText, selected && styles.sortChipTextSelected]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Sort ${sortDirection}`}
            accessibilityHint="Changes the sort order between ascending and descending."
            onPress={() =>
              setSortDirection((direction) =>
                direction === 'ascending' ? 'descending' : 'ascending',
              )
            }
            style={({ pressed }) => [
              styles.sortDirectionButton,
              pressed && styles.sortChipPressed,
            ]}
          >
            <Text style={styles.sortDirectionArrow}>
              {sortDirection === 'ascending' ? '↑' : '↓'}
            </Text>
            <Text style={styles.sortDirectionText}>
              {sortDirection === 'ascending' ? 'ASC' : 'DESC'}
            </Text>
          </Pressable>
        </View>
      )}

      {(tracks.length > 0 || playlists.length > 0) && (
        <>
          <GlassSurface light={isLightTheme} contentStyle={styles.searchBoxContent} intensity={30} style={styles.searchBox}>
            <Text style={styles.searchIcon}>⌕</Text>
            <TextInput
            accessibilityLabel={listingPlaylists ? 'Search playlists' : 'Search your songs'}
            autoCapitalize="none"
            onChangeText={setSearch}
            onSubmitEditing={Keyboard.dismiss}
            placeholder={listingPlaylists ? 'Search playlists...' : 'Search songs, albums, artists...'}
            placeholderTextColor={COLORS.muted}
            returnKeyType="search"
            selectionColor={COLORS.accent}
            style={styles.searchInput}
            value={search}
            />
            {search.length > 0 && (
              <Pressable onPress={() => setSearch('')} accessibilityLabel="Clear search">
                <Text style={styles.clearSearch}>×</Text>
              </Pressable>
            )}
          </GlassSurface>
          {!listingPlaylists && (
            <ScrollView
              contentContainerStyle={styles.filterChips}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {([
                ['all', 'All'],
                ['lyrics', 'Lyrics'],
                ['favorites', 'Favorites'],
                ['unplayed', 'Unplayed'],
                ['ai', 'AI tagged'],
                ['unavailable', 'Unavailable'],
              ] as const).map(([filter, label]) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: advancedFilter === filter }}
                  key={filter}
                  onPress={() => setAdvancedFilter(filter)}
                  style={[
                    styles.filterChip,
                    advancedFilter === filter && styles.filterChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      advancedFilter === filter && styles.filterChipTextSelected,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </>
      )}

      {notice.length > 0 && (
        <GlassSurface light={isLightTheme} contentStyle={styles.notice} intensity={28} style={styles.noticeGlass}>
          <Pressable
            accessibilityRole="alert"
            accessibilityLabel={notice}
            onPress={() => setNotice('')}
            style={styles.noticeContent}
          >
            <Text style={styles.noticeText}>{notice}</Text>
            <Text style={styles.noticeClose}>×</Text>
          </Pressable>
        </GlassSurface>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar style={isLightTheme ? 'dark' : 'light'} />
      {currentTrack && (
        <View pointerEvents="none" style={styles.audioHost}>
          <Audio
            key="audio-slot-a"
            autoPlay={false}
            context={audioContext ?? undefined}
            loop={isRepeating}
            onEnded={() => {
              if (activeAudioSlot === 'a') onAudioEnded(currentTrack.id);
            }}
            onError={(error) => {
              if (activeAudioSlot === 'a') onAudioError(currentTrack.id, error);
            }}
            onLoad={() => {
              if (activeAudioSlot === 'a') {
                onAudioLoad(currentTrack.id, 'a');
              } else if (incomingTrack) {
                onAudioLoad(incomingTrack.id, 'a');
              }
            }}
            onPause={() => {
              if (activeAudioSlot === 'a') onAudioPause(currentTrack.id);
            }}
            onPlay={() => {
              if (activeAudioSlot === 'a') onAudioPlay(currentTrack.id);
            }}
            playbackRate={playbackSpeed}
            preservesPitch
            ref={audioRefA}
            source={activeAudioSlot === 'a' ? currentTrack.uri : incomingTrack?.uri ?? ''}
            preload={gaplessPlayback ? 'auto' : 'metadata'}
          >
            {activeAudioSlot === 'a' && (
              <AudioStatusBridge onStatus={onAudioStatus} trackId={currentTrack.id} />
            )}
          </Audio>
          <Audio
            key="audio-slot-b"
            autoPlay={false}
            context={audioContext ?? undefined}
            loop={false}
            onEnded={() => {
              if (activeAudioSlot === 'b') onAudioEnded(currentTrack.id);
            }}
            onError={(error) => {
              if (activeAudioSlot === 'b') onAudioError(currentTrack.id, error);
            }}
            onLoad={() => {
              if (activeAudioSlot === 'b') {
                onAudioLoad(currentTrack.id, 'b');
              } else if (incomingTrack) {
                onAudioLoad(incomingTrack.id, 'b');
              }
            }}
            onPause={() => {
              if (activeAudioSlot === 'b') onAudioPause(currentTrack.id);
            }}
            onPlay={() => {
              if (activeAudioSlot === 'b') onAudioPlay(currentTrack.id);
            }}
            playbackRate={playbackSpeed}
            preservesPitch
            ref={audioRefB}
            source={activeAudioSlot === 'b' ? currentTrack.uri : incomingTrack?.uri ?? ''}
            preload={gaplessPlayback ? 'auto' : 'metadata'}
          >
            {activeAudioSlot === 'b' && (
              <AudioStatusBridge onStatus={onAudioStatus} trackId={currentTrack.id} />
            )}
          </Audio>
        </View>
      )}
      {hasVisitedIptvTab && (
        <View
          style={[
            styles.libraryBlurTarget,
            !isIptvTab && styles.hiddenTab,
          ]}
        >
          <IPTVScreen
            active={isIptvTab}
            bottomInset={(currentTrack ? 196 : 128) + insets.bottom}
            settings={iptvSettings}
            onSettingsChange={updateIptvSettings}
            theme={theme}
          />
        </View>
      )}
      <BlurTargetView
        ref={libraryBlurTarget}
        style={[
          styles.libraryBlurTarget,
          isIptvTab && styles.hiddenTab,
        ]}
      >
        {isSettingsOpen ? (
          <ScrollView
            contentContainerStyle={[
              styles.settingsContent,
              { paddingBottom: (currentTrack ? 196 : 128) + insets.bottom },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.topBar,
                Platform.OS === 'ios' && styles.settingsTopBar,
              ]}
            >
              {Platform.OS === 'ios' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back to library"
                  onPress={() => setIsSettingsOpen(false)}
                  style={styles.screenBackButton}
                >
                  <Text style={styles.screenBackText}>‹ BACK</Text>
                </Pressable>
              )}
              <View style={styles.brandLockup}>
                <View style={styles.brandIcon}>
                  <Text style={styles.brandIconText}>♫</Text>
                </View>
                <Text style={styles.brandName}>WAVEDECK</Text>
              </View>
            </View>
            <View style={styles.settingsHeading}>
              <Text style={styles.eyebrow}>PREFERENCES</Text>
              <Text style={styles.sectionTitle}>Settings</Text>
            </View>
            {notice.length > 0 && (
              <GlassSurface
                light={isLightTheme}
                contentStyle={styles.notice}
                intensity={28}
                style={styles.noticeGlass}
              >
                <Pressable onPress={() => setNotice('')} style={styles.noticeContent}>
                  <Text style={styles.noticeText}>{notice}</Text>
                  <Text style={styles.noticeClose}>×</Text>
                </Pressable>
              </GlassSurface>
            )}
            <GlassSurface
              light={isLightTheme}
              contentStyle={styles.settingsCardContent}
              intensity={28}
              style={styles.settingsCard}
            >
              <Text style={styles.eyebrow}>APPEARANCE</Text>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Theme</Text>
                  <Text style={styles.settingDescription}>Choose your preferred appearance.</Text>
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel={`Switch to ${isLightTheme ? 'dark' : 'light'} mode`}
                  accessibilityState={{ checked: isLightTheme, disabled: !themeReady }}
                  disabled={!themeReady}
                  onPress={() => setTheme(isLightTheme ? 'dark' : 'light')}
                  style={[styles.themeToggle, !themeReady && styles.buttonDisabled]}
                >
                  <Text style={styles.themeToggleIcon}>{isLightTheme ? '☾' : '☼'}</Text>
                  <Text style={styles.themeToggleText}>{isLightTheme ? 'LIGHT' : 'DARK'}</Text>
                </Pressable>
              </View>
              <View style={styles.settingsDivider} />
              <Text style={styles.eyebrow}>FEATURES</Text>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Gapless playback</Text>
                  <Text style={styles.settingDescription}>Preload the next track for smoother transitions.</Text>
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Gapless playback"
                  accessibilityState={{ checked: gaplessPlayback }}
                  onPress={() => setGaplessPlayback((value) => !value)}
                  style={[styles.settingSwitch, { backgroundColor: gaplessPlayback ? COLORS.accent : COLORS.controlBorder }]}
                >
                  <View style={[styles.settingSwitchKnob, { alignSelf: gaplessPlayback ? 'flex-end' : 'flex-start', backgroundColor: gaplessPlayback ? COLORS.ink : COLORS.primaryText }]} />
                </Pressable>
              </View>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                    <Text style={styles.settingTitle}>End fade</Text>
                    <Text style={styles.settingDescription}>Fade down before the next track starts.</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterChips}>
                  {[0, 3, 6, 9].map((seconds) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: crossfadeSeconds === seconds }}
                      key={seconds}
                      onPress={() => setCrossfadeSeconds(seconds)}
                      style={[styles.filterChip, crossfadeSeconds === seconds && styles.filterChipSelected]}
                    >
                      <Text style={[styles.filterChipText, crossfadeSeconds === seconds && styles.filterChipTextSelected]}>
                        {seconds === 0 ? 'OFF' : `${seconds}s`}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Player theme</Text>
                  <Text style={styles.settingDescription}>Choose an accent for the now-playing screen.</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterChips}>
                  {([
                    ['lime', '#D6F36A'],
                    ['violet', '#A99AE8'],
                    ['sunset', '#E39C76'],
                    ['ocean', '#7FC9B9'],
                  ] as const).map(([themeName, color]) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: playerTheme === themeName }}
                      key={themeName}
                      onPress={() => setPlayerTheme(themeName)}
                      style={[styles.themeSwatch, { backgroundColor: color }, playerTheme === themeName && styles.themeSwatchSelected]}
                    >
                      <Text style={styles.themeSwatchText}>{playerTheme === themeName ? '✓' : ''}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
              {Platform.OS !== 'web' && (
                <View style={styles.settingRow}>
                  <View style={styles.settingCopy}>
                    <Text style={styles.settingTitle}>Audio output</Text>
                    <Text numberOfLines={2} style={styles.settingDescription}>
                      {audioRouteName} · System-managed Bluetooth and connected speakers
                    </Text>
                  </View>
                </View>
              )}
              {Platform.OS === 'android' && (
                <ScrollView
                  accessibilityLabel="Android audio route"
                  contentContainerStyle={styles.filterChips}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                >
                  {([
                    ['systemDefault', 'System default'],
                    ['speaker', 'Speaker'],
                    ['earpiece', 'Earpiece'],
                  ] as const).map(([route, label]) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: audioRoutePreference === route }}
                      key={route}
                      onPress={() => setAudioRoutePreference(route)}
                      style={[
                        styles.filterChip,
                        audioRoutePreference === route && styles.filterChipSelected,
                      ]}
                    >
                      <Text style={[
                        styles.filterChipText,
                        audioRoutePreference === route && styles.filterChipTextSelected,
                      ]}>
                        {label}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Listening stats</Text>
                  <Text style={styles.settingDescription}>
                    {formatTime(analyticsTracks.reduce((total, track) => total + (track.listeningSeconds ?? 0), 0)).replace(/^/, '')} listened · {analyticsTracks.reduce((total, track) => total + (track.playCount ?? 0), 0)} plays
                  </Text>
                </View>
              </View>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Listening history</Text>
                  <Text style={styles.settingDescription}>
                    7 days: {formatTime(listeningHistorySummary.week)} · 30 days: {formatTime(listeningHistorySummary.month)}
                  </Text>
                </View>
              </View>
              <ScrollView
                accessibilityLabel="Listening analytics range"
                contentContainerStyle={styles.filterChips}
                horizontal
                showsHorizontalScrollIndicator={false}
              >
                {([
                  ['all', 'All time'],
                  ['month', '30 days'],
                  ['week', '7 days'],
                ] as const).map(([range, label]) => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: analyticsRange === range }}
                    key={range}
                    onPress={() => setAnalyticsRange(range)}
                    style={[styles.filterChip, analyticsRange === range && styles.filterChipSelected]}
                  >
                    <Text style={[
                      styles.filterChipText,
                      analyticsRange === range && styles.filterChipTextSelected,
                    ]}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              {(() => {
                const topTrack = [...analyticsTracks].sort((first, second) =>
                  (second.listeningSeconds ?? 0) - (first.listeningSeconds ?? 0) ||
                  (second.playCount ?? 0) - (first.playCount ?? 0),
                )[0];
                return topTrack ? (
                  <View style={styles.settingRow}>
                    <View style={styles.settingCopy}>
                      <Text style={styles.settingTitle}>Top track</Text>
                      <Text numberOfLines={2} style={styles.settingDescription}>
                        {topTrack.title} · {topTrack.playCount ?? 0} plays · {formatTime(topTrack.listeningSeconds ?? 0)}
                      </Text>
                    </View>
                  </View>
                ) : null;
              })()}
              {(() => {
                const completed = analyticsTracks.reduce(
                  (total, track) => total + (track.completedCount ?? 0),
                  0,
                );
                const skipped = analyticsTracks.reduce(
                  (total, track) => total + (track.skippedCount ?? 0),
                  0,
                );
                const completionRate = reviewHelpers.completionRate(completed, skipped);
                return (
                  <View style={styles.settingRow}>
                    <View style={styles.settingCopy}>
                      <Text style={styles.settingTitle}>Completion / skips</Text>
                      <Text style={styles.settingDescription}>
                        {completed} completed · {skipped} skipped · {completionRate}% completion
                      </Text>
                    </View>
                  </View>
                );
              })()}
              {(() => {
                const albumTotals = new Map<string, { plays: number; seconds: number }>();
                for (const track of analyticsTracks) {
                  const album = track.album?.trim() || 'Unknown album';
                  const totals = albumTotals.get(album) ?? { plays: 0, seconds: 0 };
                  totals.plays += track.playCount ?? 0;
                  totals.seconds += track.listeningSeconds ?? 0;
                  albumTotals.set(album, totals);
                }
                const topAlbum = [...albumTotals.entries()].sort((first, second) =>
                  second[1].seconds - first[1].seconds ||
                  second[1].plays - first[1].plays,
                )[0];
                return topAlbum ? (
                  <View style={styles.settingRow}>
                    <View style={styles.settingCopy}>
                      <Text style={styles.settingTitle}>Top album</Text>
                      <Text numberOfLines={2} style={styles.settingDescription}>
                        {topAlbum[0]} · {topAlbum[1].plays} plays · {formatTime(topAlbum[1].seconds)}
                      </Text>
                    </View>
                  </View>
                ) : null;
              })()}
              {(() => {
                const artistTotals = new Map<string, { plays: number; seconds: number }>();
                for (const track of analyticsTracks) {
                  const artist = track.artist.trim() || 'Unknown artist';
                  const totals = artistTotals.get(artist) ?? { plays: 0, seconds: 0 };
                  totals.plays += track.playCount ?? 0;
                  totals.seconds += track.listeningSeconds ?? 0;
                  artistTotals.set(artist, totals);
                }
                const topArtist = [...artistTotals.entries()].sort((first, second) =>
                  second[1].seconds - first[1].seconds ||
                  second[1].plays - first[1].plays,
                )[0];
                return topArtist ? (
                  <View style={styles.settingRow}>
                    <View style={styles.settingCopy}>
                      <Text style={styles.settingTitle}>Top artist</Text>
                      <Text numberOfLines={2} style={styles.settingDescription}>
                        {topArtist[0]} · {topArtist[1].plays} plays · {formatTime(topArtist[1].seconds)}
                      </Text>
                    </View>
                  </View>
                ) : (
                  <View style={styles.settingRow}>
                    <View style={styles.settingCopy}>
                      <Text style={styles.settingTitle}>No listening history</Text>
                      <Text style={styles.settingDescription}>Play a song to populate analytics.</Text>
                    </View>
                  </View>
                );
              })()}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Export listening analytics"
                onPress={() => void exportAnalytics()}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>Export listening analytics (JSON)</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reset listening analytics"
                onPress={resetAnalytics}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>Reset listening analytics</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Export library as M3U8"
                onPress={() => void exportM3u8()}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>Export library playlist (.m3u8)</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Import M3U8 playlist"
                onPress={() => void importM3u8()}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>Import M3U/M3U8 playlist</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Review ${findDuplicateGroups().length} duplicate groups`}
                onPress={() => {
                  const groups = findDuplicateGroups();
                  if (groups.length === 0) {
                    setNotice('No duplicate tracks found.');
                    return;
                  }
                  openDuplicateReview();
                }}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>
                  Review duplicates ({findDuplicateGroups().length} groups)
                </Text>
              </Pressable>
              {Platform.OS === 'web' ? (
                <View style={styles.settingRow}>
                  <View style={styles.settingCopy}>
                    <Text style={styles.settingTitle}>AI features</Text>
                    <Text style={styles.settingDescription}>
                      On-device music analysis is available in the iOS and Android apps.
                    </Text>
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="AI features"
                  accessibilityState={{
                    checked: aiEnabled,
                    disabled: !aiSettingsReady,
                  }}
                  disabled={!aiSettingsReady}
                  onPress={() => void toggleAiFeatures()}
                  style={[styles.settingRow, !aiSettingsReady && styles.buttonDisabled]}
                >
                  <View style={styles.settingCopy}>
                    <Text style={styles.settingTitle}>AI features</Text>
                    <Text style={styles.settingDescription}>
                      On-device genre, mood, and theme suggestions.
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.settingSwitch,
                      { backgroundColor: aiEnabled ? COLORS.accent : COLORS.controlBorder },
                    ]}
                  >
                    <View
                      style={[
                        styles.settingSwitchKnob,
                        {
                          alignSelf: aiEnabled ? 'flex-end' : 'flex-start',
                          backgroundColor: aiEnabled ? COLORS.ink : COLORS.primaryText,
                        },
                      ]}
                    />
                  </View>
                </Pressable>
              )}
              {Platform.OS !== 'web' && (
                <Text style={styles.settingsNote}>
                  {aiEnabled
                    ? `${aiAnalyzedCount} of ${tracks.length} songs analyzed${
                        isAiAnalyzing ? ' · analyzing next song' : ''
                      }${aiFailedCount > 0 ? ` · ${aiFailedCount} could not be read` : ''}.`
                    : 'Off by default. Audio is analyzed on this device only.'}
                </Text>
              )}
              {Platform.OS !== 'web' && aiEnabled && aiFailedCount > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Retry analysis for ${aiFailedCount} failed songs`}
                  disabled={isAiAnalyzing}
                  onPress={() => void retryFailedAiAnalysis()}
                  style={({ pressed }) => [
                    styles.aiRetryButton,
                    pressed && styles.buttonPressed,
                    isAiAnalyzing && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.aiRetryButtonText}>Retry failed songs</Text>
                </Pressable>
              )}
              {Platform.OS !== 'web' && aiEnabled && tracks.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reanalyze all songs"
                  accessibilityState={{
                    disabled: isAiAnalyzing || isAiReanalyzingAll,
                  }}
                  disabled={isAiAnalyzing || isAiReanalyzingAll}
                  onPress={() => void reanalyzeAllTracks()}
                  style={({ pressed }) => [
                    styles.aiRetryButton,
                    pressed && styles.buttonPressed,
                    (isAiAnalyzing || isAiReanalyzingAll) && styles.buttonDisabled,
                  ]}
                >
                  <Text style={styles.aiRetryButtonText}>
                    {isAiReanalyzingAll ? 'Analyzing all songs…' : 'Reanalyze all songs'}
                  </Text>
                </Pressable>
              )}
              {Platform.OS !== 'web' && aiEnabled && (
                <Text style={styles.settingsNote}>
                  OS background runs are best-effort. YAMNet provides general audio labels, not
                  definitive music metadata.
                </Text>
              )}
            </GlassSurface>
            <GlassSurface
              light={isLightTheme}
              contentStyle={styles.settingsCardContent}
              intensity={28}
              style={[styles.settingsCard, styles.settingsImportCard]}
            >
              <Text style={styles.eyebrow}>IPTV</Text>
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Shared appearance</Text>
                  <Text style={styles.settingDescription}>
                    The IPTV tab uses the {theme} theme selected above.
                  </Text>
                </View>
              </View>
              <View style={styles.settingsDivider} />
              <View style={styles.settingRow}>
                <View style={styles.settingCopy}>
                  <Text style={styles.settingTitle}>Playback output</Text>
                  <Text style={styles.settingDescription}>
                    IPTV follows the system media route. Choose Bluetooth from
                    your device’s audio output controls.
                    {Platform.OS === 'ios' ? ' Use AirPlay in the IPTV player.' : ''}
                    {Platform.OS !== 'web'
                      ? ' Cast with Chromecast from the IPTV player.'
                      : ' Chromecast is available in native builds.'}
                  </Text>
                </View>
              </View>
              <Text style={styles.settingsNote}>
                The music equalizer does not process IPTV video audio yet.
                AirPlay and Chromecast play the stream on the receiving device.
                Add playlists and guides in the IPTV tab.
              </Text>
            </GlassSurface>
            <GlassSurface
              light={isLightTheme}
              contentStyle={styles.settingsCardContent}
              intensity={28}
              style={[styles.settingsCard, styles.settingsImportCard]}
            >
              <Text style={styles.eyebrow}>MUSIC LIBRARY</Text>
              <Text style={styles.settingDescription}>
                Add songs and folders to your library.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add music from files"
                accessibilityState={{
                  disabled: isImporting || isLoading || isScanningDropFolder,
                }}
                disabled={isImporting || isLoading || isScanningDropFolder}
                onPress={() => void importSongs()}
                style={({ pressed }) => [
                  styles.addMenuOption,
                  pressed && styles.buttonPressed,
                  (isImporting || isLoading || isScanningDropFolder) &&
                    styles.buttonDisabled,
                ]}
              >
                <DockIcon name="files" color={COLORS.accent} />
                <Text style={styles.addMenuOptionText}>
                  {isImporting ? 'Adding music…' : 'Add music from files'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add a music folder"
                accessibilityState={{
                  disabled: isImporting || isLoading || isScanningDropFolder,
                }}
                disabled={isImporting || isLoading || isScanningDropFolder}
                onPress={() => void importMusicFolder()}
                style={({ pressed }) => [
                  styles.addMenuOption,
                  pressed && styles.buttonPressed,
                  (isImporting || isLoading || isScanningDropFolder) &&
                    styles.buttonDisabled,
                ]}
              >
                <DockIcon name="folder" color={COLORS.accent} />
                <Text style={styles.addMenuOptionText}>Import a music folder</Text>
              </Pressable>
              {Platform.OS !== 'web' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Scan existing folder for music without copying"
                  accessibilityState={{
                    disabled: isImporting || isLoading || isScanningDropFolder,
                  }}
                  disabled={isImporting || isLoading || isScanningDropFolder}
                  onPress={() => void scanExistingMusicFolder()}
                  style={({ pressed }) => [
                    styles.addMenuOption,
                    pressed && styles.buttonPressed,
                    (isImporting || isLoading || isScanningDropFolder) &&
                      styles.buttonDisabled,
                  ]}
                >
                  <DockIcon name="folder" color={COLORS.accent} />
                  <View style={styles.settingCopy}>
                    <Text style={styles.addMenuOptionText}>
                      Scan existing folder for music
                    </Text>
                    <Text style={styles.settingDescription}>
                      Add tracks without copying audio into WaveDeck.
                    </Text>
                  </View>
                </Pressable>
              )}
              {Platform.OS === 'android' && (
                <>
                  <View style={styles.addMenuDivider} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      dropFolderUri ? 'Change music folder' : 'Set music folder'
                    }
                    accessibilityState={{
                      disabled: isImporting || isLoading || isScanningDropFolder,
                    }}
                    disabled={isImporting || isLoading || isScanningDropFolder}
                    onPress={() => void chooseDropFolder()}
                    style={({ pressed }) => [
                      styles.addMenuOption,
                      pressed && styles.buttonPressed,
                      (isImporting || isLoading || isScanningDropFolder) &&
                        styles.buttonDisabled,
                    ]}
                  >
                    <DockIcon name="folder" color={COLORS.accent} />
                    <Text style={styles.addMenuOptionText}>
                      {dropFolderUri ? 'Change music folder' : 'Set music folder'}
                    </Text>
                  </Pressable>
                  {dropFolderUri && (
                    <>
                      <Text numberOfLines={1} style={styles.addMenuStatus}>
                        {isScanningDropFolder
                          ? dropFolderScanProgress?.phase === 'importing'
                            ? `Adding songs · ${dropFolderScanProgress.processed} of ${dropFolderScanProgress.found}`
                            : dropFolderScanProgress
                              ? `Scanning folder · ${dropFolderScanProgress.found} new ${
                                  dropFolderScanProgress.found === 1
                                    ? 'audio file'
                                    : 'audio files'
                                } found`
                              : 'Scanning folder…'
                          : `Connected · ${new Directory(dropFolderUri).name}`}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Scan music folder now"
                        accessibilityState={{
                          disabled: isScanningDropFolder || isLoading,
                        }}
                        disabled={isScanningDropFolder || isLoading}
                        onPress={() => {
                          setDropFolderScanProgress({
                            phase: 'scanning',
                            found: 0,
                            processed: 0,
                          });
                          setDropFolderScanRequest((request) => request + 1);
                        }}
                        style={({ pressed }) => [
                          styles.addMenuOption,
                          pressed && styles.buttonPressed,
                          (isScanningDropFolder || isLoading) &&
                            styles.buttonDisabled,
                        ]}
                      >
                        {isScanningDropFolder ? (
                          <View style={styles.scanButtonContent}>
                            <ActivityIndicator size="small" color={COLORS.accent} />
                            <Text style={styles.addMenuOptionText}>
                              {dropFolderScanProgress?.phase === 'importing'
                                ? 'Adding songs…'
                                : 'Scanning…'}
                            </Text>
                          </View>
                        ) : (
                          <Text style={styles.addMenuOptionText}>Scan folder now</Text>
                        )}
                      </Pressable>
                    </>
                  )}
                </>
              )}
            </GlassSurface>
          </ScrollView>
        ) : (
          <FlatList
            data={libraryItems}
            keyExtractor={(item) =>
              item.kind === 'group'
                ? item.group.id
                : item.kind === 'playlist'
                  ? item.playlist.id
                  : item.track.id
            }
            renderItem={({ item, index }) =>
              item.kind === 'group'
                ? renderGroup(item.group)
                : item.kind === 'playlist'
                  ? renderPlaylist(item.playlist)
                  : renderTrack({ item: item.track, index })
            }
            ListHeaderComponent={listHeader}
            ListEmptyComponent={
              isLoading ? (
                <View style={styles.emptyState}>
                  <ActivityIndicator color={COLORS.accent} />
                  <Text style={styles.emptyCaption}>Opening your library…</Text>
                </View>
              ) : listingPlaylists && playlists.length === 0 ? (
                <View style={styles.emptyState}>
                  <View style={styles.emptyArtwork}>
                    <Text style={styles.emptyNote}>♫</Text>
                  </View>
                  <Text style={styles.emptyTitle}>Make it yours.</Text>
                  <Text style={styles.emptyCaption}>
                    Create a playlist, then add songs from your library.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !playlistsReady }}
                    disabled={!playlistsReady}
                    onPress={() => openPlaylistEditor()}
                    style={styles.emptyCreateButton}
                  >
                    <Text style={styles.newPlaylistButtonText}>＋ CREATE PLAYLIST</Text>
                  </Pressable>
                </View>
              ) : tracks.length === 0 && !selectedPlaylist && !listingPlaylists ? (
                <View style={styles.emptyState}>
                  <View style={styles.emptyArtwork}>
                    <Text style={styles.emptyNote}>♫</Text>
                  </View>
                  <Text style={styles.emptyTitle}>A little quiet in here.</Text>
                  <Text style={styles.emptyCaption}>
                    Add songs from your device and they’ll be ready whenever you are.
                  </Text>
                </View>
              ) : (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>
                    {selectedPlaylist
                      ? 'This playlist is empty'
                      : listingGroups
                        ? `No ${activeModeLabel.toLowerCase()} found`
                        : 'No matches'}
                  </Text>
                  <Text style={styles.emptyCaption}>
                    {selectedPlaylist
                      ? 'Use the plus button beside a song to add it to this playlist.'
                      : listingGroups
                        ? 'Try another search or choose a different category.'
                        : 'Try a different search or category.'}
                  </Text>
                </View>
              )
            }
            contentContainerStyle={[
              styles.listContent,
              {
                paddingBottom:
                  (currentTrack ? 196 : 128) +
                  (isBrowseMenuOpen ? 260 : 0) +
                  insets.bottom,
              },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          />
        )}
      </BlurTargetView>

      <View style={styles.bottomDock}>
        <View
          style={[
            styles.dockContent,
            { paddingBottom: Math.max(insets.bottom, 14) },
          ]}
        >
          {currentTrack && (
            <GlassSurface
              blurTarget={libraryBlurTarget}
              light={isLightTheme}
              contentStyle={styles.miniPlayerContent}
              intensity={35}
              style={styles.miniPlayerGlass}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open player for ${currentTrack.title}`}
                onPress={openPlayer}
                style={styles.miniPlayer}
              >
                <Artwork seed={currentTrack.id} size={44} uri={getTrackArtworkUri(currentTrack)} styles={styles} />
                <View style={styles.miniInfo}>
                  <Text numberOfLines={1} style={styles.miniTitle}>{currentTrack.title}</Text>
                  <Text numberOfLines={1} style={styles.miniArtist}>{currentTrack.artist}</Text>
                  <ProgressBar
                    compact
                    currentTime={playback.currentTime}
                    duration={playback.duration}
                    onSeek={seekTo}
                    styles={styles}
                  />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous song"
                  accessibilityHint="Hold to rewind the current song."
                  onPressIn={(event) => {
                    event.stopPropagation();
                    seekHoldActiveRef.current = false;
                  }}
                  onLongPress={(event) => {
                    event.stopPropagation();
                    startSeeking(-1);
                  }}
                  onPressOut={stopSeeking}
                  onPress={(event) => {
                    event.stopPropagation();
                    if (seekHoldActiveRef.current) {
                      seekHoldActiveRef.current = false;
                      return;
                    }
                    moveTrack(-1);
                  }}
                  hitSlop={8}
                  style={styles.miniSkipButton}
                >
                  <Text style={styles.miniSkipGlyph}>|◀</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={playback.playing ? 'Pause' : 'Play'}
                  onPress={(event) => {
                    event.stopPropagation();
                    togglePlayback();
                  }}
                  hitSlop={12}
                  style={styles.miniPlayButton}
                >
                  <DockIcon name={playback.playing ? 'pause' : 'play'} color={COLORS.ink} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next song"
                  accessibilityHint="Hold to fast-forward the current song."
                  onPressIn={(event) => {
                    event.stopPropagation();
                    seekHoldActiveRef.current = false;
                  }}
                  onLongPress={(event) => {
                    event.stopPropagation();
                    startSeeking(1);
                  }}
                  onPressOut={stopSeeking}
                  onPress={(event) => {
                    event.stopPropagation();
                    if (seekHoldActiveRef.current) {
                      seekHoldActiveRef.current = false;
                      return;
                    }
                    moveTrack(1);
                  }}
                  hitSlop={8}
                  style={styles.miniSkipButton}
                >
                  <Text style={styles.miniSkipGlyph}>▶|</Text>
                </Pressable>
              </Pressable>
            </GlassSurface>
          )}
          {isBrowseMenuOpen && (
            <GlassSurface
              blurTarget={libraryBlurTarget}
              light={isLightTheme}
              contentStyle={styles.browseMenuContent}
              intensity={78}
              style={styles.browseMenu}
            >
              {BROWSE_MENU_MODES.map((mode) => {
                const selected = browseMode === mode.id;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={mode.label}
                    accessibilityState={{ selected }}
                    key={mode.id}
                    onPress={() => {
                      setBrowseMode(mode.id);
                      setSelectedGroup(null);
                      setSelectedPlaylistId(null);
                      setIsBrowseMenuOpen(false);
                      setIsSettingsOpen(false);
                    }}
                    style={[
                      styles.addMenuOption,
                      selected && styles.browseTabSelected,
                    ]}
                  >
                    <DockIcon
                      name={mode.icon}
                      color={selected ? COLORS.accent : COLORS.secondaryText}
                    />
                    <Text
                      style={[
                        styles.addMenuOptionText,
                        selected && styles.browseTabTextSelected,
                      ]}
                    >
                      {mode.label}
                    </Text>
                  </Pressable>
                );
              })}
            </GlassSurface>
          )}
          <GlassSurface
            blurTarget={libraryBlurTarget}
            light={isLightTheme}
            contentStyle={styles.navigationBarContent}
            intensity={78}
            style={styles.navigationBar}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Browse categories, current category ${activeBrowseMode.label}`}
              accessibilityState={{ expanded: isBrowseMenuOpen }}
              onPress={() => {
                setIsIptvTab(false);
                setIsBrowseMenuOpen((isOpen) => isIptvTab ? false : !isOpen);
              }}
              style={[
                styles.browseTab,
                isBrowseSelected && styles.browseTabSelected,
              ]}
            >
              <DockIcon
                name={activeBrowseMode.icon}
                color={isBrowseSelected ? COLORS.dockSelectedText : COLORS.dockText}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.browseTabText,
                  isBrowseSelected && styles.browseTabTextSelected,
                ]}
              >
                {isBrowseSelected ? activeBrowseMode.label : 'Browse'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Playlists"
              accessibilityState={{ selected: isPlaylistsSelected }}
              onPress={() => {
                setIsIptvTab(false);
                setIsBrowseMenuOpen(false);
                setIsSettingsOpen(false);
                setBrowseMode('playlists');
                setSelectedGroup(null);
                setSelectedPlaylistId(null);
              }}
              style={[
                styles.browseTab,
                isPlaylistsSelected && styles.browseTabSelected,
              ]}
            >
              <DockIcon
                name="playlists"
                color={
                  isPlaylistsSelected ? COLORS.dockSelectedText : COLORS.dockText
                }
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.browseTabText,
                  isPlaylistsSelected && styles.browseTabTextSelected,
                ]}
              >
                Playlists
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Settings"
              accessibilityState={{ selected: isSettingsOpen }}
              onPress={() => {
                setIsIptvTab(false);
                setIsBrowseMenuOpen(false);
                setIsSettingsOpen(true);
              }}
              style={[
                styles.browseTab,
                !isIptvTab && isSettingsOpen && styles.browseTabSelected,
              ]}
            >
              <DockIcon
                name="settings"
                color={
                  !isIptvTab && isSettingsOpen
                    ? COLORS.dockSelectedText
                    : COLORS.dockText
                }
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.browseTabText,
                  !isIptvTab && isSettingsOpen && styles.browseTabTextSelected,
                ]}
              >
                Settings
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="IPTV"
              accessibilityState={{ selected: isIptvTab }}
              onPress={() => {
                setIsIptvTab(true);
                setHasVisitedIptvTab(true);
                setIsBrowseMenuOpen(false);
                setIsSettingsOpen(false);
              }}
              style={[
                styles.browseTab,
                isIptvTab && styles.browseTabSelected,
              ]}
            >
              <Text
                style={[
                  styles.browseTabText,
                  isIptvTab && styles.browseTabTextSelected,
                ]}
              >
                IPTV
              </Text>
            </Pressable>
          </GlassSurface>
        </View>
      </View>

      <Modal
        animationType="slide"
        onRequestClose={() => setIsPlayerOpen(false)}
        presentationStyle="fullScreen"
        visible={isPlayerOpen && currentTrack !== null}
      >
        <SafeAreaView
          style={[
            styles.playerScreen,
            { borderTopColor: PLAYER_THEMES[playerTheme], borderTopWidth: 2 },
          ]}
        >
          <View style={styles.playerTopBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to library"
              onPress={() => setIsPlayerOpen(false)}
              hitSlop={12}
            >
              <Text style={styles.closePlayer}>‹</Text>
            </Pressable>
            <View style={styles.playerTopCopy}>
              <Text style={styles.eyebrow}>NOW PLAYING</Text>
              <Text style={styles.playerTopTitle}>FROM YOUR LIBRARY</Text>
            </View>
            <View style={styles.playerTopActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={sleepTimerEndsAt ? 'Change sleep timer' : 'Set sleep timer'}
                onPress={() => setIsSleepTimerOpen(true)}
                style={styles.queueButton}
              >
                <Text style={styles.equalizerButtonIcon}>{sleepTimerEndsAt ? '◷' : '○'}</Text>
                {sleepTimerEndsAt && <Text style={styles.queueButtonCount}>{sleepTimerRemainingMinutes}</Text>}
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open queue, ${playbackQueue.length} songs`}
                onPress={() => {
                  setIsAddingQueueTracks(false);
                  setIsQueueOpen(true);
                }}
                style={styles.queueButton}
              >
                <Text style={styles.equalizerButtonIcon}>☷</Text>
                <Text style={styles.queueButtonCount}>{playbackQueue.length}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  Platform.OS === 'web'
                    ? 'Equalizer is unavailable in the web player'
                    : 'Open equalizer'
                }
                accessibilityState={{ disabled: !equalizerLoaded }}
                disabled={!equalizerLoaded}
                onPress={() => {
                  if (Platform.OS === 'web') {
                    setNotice('Equalizer processing is available in the iOS and Android apps.');
                    return;
                  }
                  setIsEqualizerOpen(true);
                }}
                style={styles.equalizerButton}
              >
                <Text style={styles.equalizerButtonIcon}>♫</Text>
              </Pressable>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={styles.playerContent}
            showsVerticalScrollIndicator={false}
          >
            {currentTrack && (
              <GlassSurface light={isLightTheme} contentStyle={styles.artworkFrameContent} intensity={30} style={styles.artworkFrame}>
                <Artwork
                  seed={currentTrack.id}
                  size={playerArtworkSize - 18}
                  uri={getTrackArtworkUri(currentTrack)}
                  styles={styles}
                />
              </GlassSurface>
            )}
            <View style={styles.nowPlayingInfo}>
              <Text numberOfLines={2} style={styles.nowPlayingTitle}>
                {currentTrack?.title}
              </Text>
              <Text numberOfLines={1} style={styles.nowPlayingArtist}>
                {currentTrack?.artist}
              </Text>
            </View>

            <GlassSurface light={isLightTheme} contentStyle={styles.playerProgress} intensity={26} style={styles.progressGlass}>
              <ProgressBar
                currentTime={playback.currentTime}
                duration={playback.duration}
                draggable
                onSeek={seekTo}
                styles={styles}
              />
            </GlassSurface>
            <View style={styles.volumeControl}>
              <Text style={styles.volumeIcon}>−</Text>
              <Slider
                accessibilityLabel={
                  Platform.OS === 'web' ? 'Playback volume' : 'System media volume'
                }
                maximumTrackTintColor={COLORS.border}
                maximumValue={1}
                minimumTrackTintColor={COLORS.accent}
                minimumValue={0}
                onValueChange={changeVolume}
                style={styles.volumeSlider}
                value={playerVolume}
              />
              <Text style={styles.volumeValue}>{Math.round(playerVolume * 100)}%</Text>
            </View>
            <ScrollView
              accessibilityLabel="Playback speed"
              contentContainerStyle={styles.filterChips}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {[0.75, 1, 1.25, 1.5, 2].map((speed) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: playbackSpeed === speed }}
                  key={speed}
                  onPress={() => setPlaybackSpeed(speed)}
                  style={[
                    styles.filterChip,
                    playbackSpeed === speed && styles.filterChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      playbackSpeed === speed && styles.filterChipTextSelected,
                    ]}
                  >
                    {speed}x
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            <GlassSurface light={isLightTheme} contentStyle={styles.controls} intensity={30} style={styles.controlsGlass}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle shuffle"
                accessibilityState={{ checked: isShuffling }}
                onPress={toggleShuffle}
                style={styles.sideControl}
              >
                <Text style={[styles.controlGlyph, isShuffling && styles.selectedControl]}>⤨</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous song"
                accessibilityHint="Hold to rewind the current song."
                onPressIn={() => {
                  seekHoldActiveRef.current = false;
                }}
                onLongPress={() => startSeeking(-1)}
                onPressOut={stopSeeking}
                onPress={() => {
                  if (seekHoldActiveRef.current) {
                    seekHoldActiveRef.current = false;
                    return;
                  }
                  moveTrack(-1);
                }}
                style={styles.skipButton}
              >
                <Text style={styles.skipGlyph}>|◀</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={playback.playing ? 'Pause' : 'Play'}
                onPress={togglePlayback}
                style={styles.mainPlayButton}
              >
                <Text style={styles.mainPlayGlyph}>{playback.playing ? 'Ⅱ' : '▶'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next song"
                accessibilityHint="Hold to fast-forward the current song."
                onPressIn={() => {
                  seekHoldActiveRef.current = false;
                }}
                onLongPress={() => startSeeking(1)}
                onPressOut={stopSeeking}
                onPress={() => {
                  if (seekHoldActiveRef.current) {
                    seekHoldActiveRef.current = false;
                    return;
                  }
                  moveTrack(1);
                }}
                style={styles.skipButton}
              >
                <Text style={styles.skipGlyph}>▶|</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  isRepeating
                    ? 'Repeat one; press for repeat all'
                    : isRepeatAll
                      ? 'Repeat all; press to turn repeat off'
                      : 'Repeat off; press for repeat one'
                }
                onPress={() => {
                  if (!isRepeating && !isRepeatAll) {
                    setIsRepeating(true);
                  } else if (isRepeating) {
                    setIsRepeating(false);
                    setIsRepeatAll(true);
                  } else {
                    setIsRepeatAll(false);
                  }
                }}
                style={styles.sideControl}
              >
                <Text style={[
                  styles.controlGlyph,
                  (isRepeating || isRepeatAll) && styles.selectedControl,
                ]}>
                  {isRepeating ? '↻1' : isRepeatAll ? '↻∞' : '↻'}
                </Text>
              </Pressable>
            </GlassSurface>

            <View style={styles.playerFooter}>
              <Text style={styles.localFileGlyph}>▣</Text>
              <Text style={styles.localFileText}>PLAYING FROM THIS DEVICE</Text>
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={() => setDuplicateReviewGroups([])}
        transparent
        visible={duplicateReviewGroups.length > 0}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setDuplicateReviewGroups([])}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={[styles.detailsSheet, styles.queueSheet]}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>DUPLICATE REVIEW</Text>
                <Text style={styles.detailsTitle}>
                  {duplicateReviewGroups.length} groups
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close duplicate review"
                onPress={() => setDuplicateReviewGroups([])}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.queueList}>
              {duplicateReviewGroups.map((group) => (
                <View key={group.map((track) => track.id).join('|')} style={styles.trackCard}>
                  {group.map((track) => (
                    <View key={track.id} style={styles.trackRow}>
                      <View style={styles.trackInfo}>
                        <Text numberOfLines={1} style={styles.trackTitle}>{track.title}</Text>
                        <Text numberOfLines={1} style={styles.trackArtist}>
                          {track.artist} · {track.playCount ?? 0} plays
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Keep ${track.title}`}
                        onPress={() => keepDuplicateTrack(track, group)}
                        style={styles.trackOption}
                      >
                        <Text style={styles.trackOptionText}>KEEP</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ))}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={() => setIsQueueOpen(false)}
        transparent
        visible={isQueueOpen}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setIsQueueOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={[styles.detailsSheet, styles.queueSheet]}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>{isAddingQueueTracks ? 'YOUR LIBRARY' : 'PLAYBACK QUEUE'}</Text>
                <Text style={styles.detailsTitle}>
                  {isAddingQueueTracks ? 'Add songs' : `Up next · ${playbackQueue.length}`}
                </Text>
                {!isAddingQueueTracks && (
                  <Text style={styles.queueHint}>Drag ⠿ to rearrange</Text>
                )}
              </View>
              <View style={styles.queueHeaderActions}>
                {!isAddingQueueTracks && playbackQueue.length > 0 && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Clear playback queue"
                    onPress={() => {
                      const clearQueue = () => {
                        setPlaybackQueueSynced([]);
                        setNotice('Playback queue cleared.');
                      };
                      if (Platform.OS === 'web') {
                        if (globalThis.confirm('Clear the playback queue?')) clearQueue();
                      } else {
                        Alert.alert(
                          'Clear playback queue?',
                          'This removes queue entries only. Your library and playlists will remain unchanged.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Clear', style: 'destructive', onPress: clearQueue },
                          ],
                        );
                      }
                    }}
                    style={styles.queueAddButton}
                  >
                    <Text style={styles.queueAddButtonText}>CLEAR</Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isAddingQueueTracks ? 'Back to queue' : 'Add songs to queue'}
                  onPress={() => setIsAddingQueueTracks((value) => !value)}
                  style={styles.queueAddButton}
                >
                  <Text style={styles.queueAddButtonText}>{isAddingQueueTracks ? 'QUEUE' : '＋ ADD'}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close playback queue"
                  onPress={() => setIsQueueOpen(false)}
                  hitSlop={10}
                >
                  <Text style={styles.detailsClose}>×</Text>
                </Pressable>
              </View>
            </View>
            <ScrollView
              contentContainerStyle={styles.queueList}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {isAddingQueueTracks ? (
                tracks.filter((track) =>
                  track.unavailable !== true &&
                  !playbackQueue.some((item) => item.id === track.id),
                ).length === 0 ? (
                  <Text style={styles.playlistEmptyHint}>Every library song is already in the queue.</Text>
                ) : (
                  tracks
                    .filter((track) =>
                      track.unavailable !== true &&
                      !playbackQueue.some((item) => item.id === track.id),
                    )
                    .map((track) => (
                      <View
                        key={track.id}
                        style={[
                          styles.queueRow,
                          draggingQueueTrackId === track.id && styles.queueRowDragging,
                        ]}
                      >
                        <Artwork seed={track.id} size={42} uri={getTrackArtworkUri(track)} styles={styles} />
                        <View style={styles.queueTrackCopy}>
                          <Text numberOfLines={1} style={styles.queueTrackTitle}>{track.title}</Text>
                          <Text numberOfLines={1} style={styles.queueTrackArtist}>{track.artist}</Text>
                        </View>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Add ${track.title} to queue`}
                          onPress={() => addTracksToQueue([track], track.title)}
                          style={styles.queueActionButton}
                        >
                          <Text style={styles.queueAddButtonText}>＋</Text>
                        </Pressable>
                      </View>
                    ))
                )
              ) : playbackQueue.length === 0 ? (
                <Text style={styles.playlistEmptyHint}>The playback queue is empty.</Text>
              ) : (
                playbackQueue.map((track, index) => (
                  <Animated.View
                    key={track.id}
                    style={[
                      styles.queueRow,
                      draggingQueueTrackId === track.id && styles.queueRowDragging,
                      Platform.OS === 'web' &&
                        queueRowOffsets.has(track.id) && {
                          transform: [
                            { translateY: queueRowOffsets.get(track.id) ?? 0 },
                          ],
                        },
                    ]}
                  >
                    <Artwork seed={track.id} size={42} uri={getTrackArtworkUri(track)} styles={styles} />
                    <QueueDragHandle
                      id={track.id}
                      index={index}
                      onDragStateChange={setDraggingQueueTrackId}
                      onMove={moveQueueTrack}
                      styles={styles}
                      title={track.title}
                    />
                    <View style={styles.queueTrackCopy}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.queueTrackTitle,
                          currentTrack?.id === track.id && styles.activeTrackTitle,
                        ]}
                      >
                        {currentTrack?.id === track.id ? '♫  ' : ''}{track.title}
                      </Text>
                      <Text numberOfLines={1} style={styles.queueTrackArtist}>{track.artist}</Text>
                    </View>
                    <View style={styles.queueActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${track.title} from queue`}
                        onPress={() => removeQueueTrack(track, index)}
                        style={styles.queueActionButton}
                      >
                        <Text style={styles.removeButtonText}>×</Text>
                      </Pressable>
                    </View>
                  </Animated.View>
                ))
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="fade"
        onRequestClose={() => setTrackOptionsTrack(null)}
        transparent
        visible={trackOptionsTrack !== null}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setTrackOptionsTrack(null)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={[styles.detailsSheet, styles.trackOptionsSheet]}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>SONG OPTIONS</Text>
                <Text numberOfLines={1} style={styles.detailsTitle}>
                  {trackOptionsTrack?.title}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close song options"
                onPress={() => setTrackOptionsTrack(null)}
                hitSlop={10}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <View style={styles.trackOptionsList}>
              {trackOptionsTrack?.unavailable === true && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Rescan folders to restore unavailable track"
                  onPress={() => {
                    setTrackOptionsTrack(null);
                    setDropFolderScanRequest((request) => request + 1);
                    void scanExistingMusicFolder();
                  }}
                  style={({ pressed }) => [
                    styles.trackOption,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.trackOptionText}>Restore access / rescan</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Add ${trackOptionsTrack?.title ?? 'song'} to playback queue`}
                onPress={() => {
                  if (trackOptionsTrack) {
                    addTracksToQueue([trackOptionsTrack], trackOptionsTrack.title);
                  }
                  setTrackOptionsTrack(null);
                }}
                style={({ pressed }) => [
                  styles.trackOption,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.trackOptionText}>Add to queue</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Manage playlists for ${trackOptionsTrack?.title ?? 'song'}`}
                accessibilityState={{ disabled: !playlistsReady }}
                disabled={!playlistsReady}
                onPress={() => {
                  if (trackOptionsTrack) setPlaylistTrack(trackOptionsTrack);
                  setTrackOptionsTrack(null);
                }}
                style={({ pressed }) => [
                  styles.trackOption,
                  pressed && styles.buttonPressed,
                  !playlistsReady && styles.buttonDisabled,
                ]}
              >
                <Text style={styles.trackOptionText}>Manage playlists</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Edit metadata for ${trackOptionsTrack?.title ?? 'song'}`}
                onPress={() => {
                  if (trackOptionsTrack) openMetadataEditor(trackOptionsTrack);
                  setTrackOptionsTrack(null);
                }}
                style={({ pressed }) => [
                  styles.trackOption,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.trackOptionText}>Edit metadata</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View tags for ${trackOptionsTrack?.title ?? 'song'}`}
                onPress={() => {
                  if (trackOptionsTrack) setDetailsTrack(trackOptionsTrack);
                  setTrackOptionsTrack(null);
                }}
                style={({ pressed }) => [
                  styles.trackOption,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.trackOptionText}>View information</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Change artwork for ${trackOptionsTrack?.title ?? 'song'}`}
                onPress={() => {
                  if (trackOptionsTrack) void changeTrackArtwork(trackOptionsTrack);
                  setTrackOptionsTrack(null);
                }}
                style={({ pressed }) => [
                  styles.trackOption,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.trackOptionText}>Change artwork</Text>
              </Pressable>
              {trackOptionsTrack?.customArtworkUri && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Clear custom artwork for ${trackOptionsTrack.title}`}
                  onPress={() => {
                    if (trackOptionsTrack) void clearTrackArtwork(trackOptionsTrack);
                    setTrackOptionsTrack(null);
                  }}
                  style={({ pressed }) => [
                    styles.trackOption,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.trackOptionText}>Clear custom artwork</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${trackOptionsTrack?.title ?? 'song'} from library`}
                onPress={() => {
                  if (trackOptionsTrack) removeTrack(trackOptionsTrack);
                  setTrackOptionsTrack(null);
                }}
                style={({ pressed }) => [
                  styles.trackOption,
                  styles.trackOptionDestructive,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.trackOptionDestructiveText}>Remove from library</Text>
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="fade"
        onRequestClose={() => setDetailsTrack(null)}
        transparent
        visible={detailsTrack !== null}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setDetailsTrack(null)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={styles.detailsSheet}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>TRACK INFORMATION</Text>
                <Text numberOfLines={1} style={styles.detailsTitle}>
                  {detailsTrack?.title}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close song details"
                onPress={() => setDetailsTrack(null)}
                hitSlop={10}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <ScrollView
              contentContainerStyle={styles.detailsList}
              showsVerticalScrollIndicator={false}
            >
              {Object.entries(detailsTrack?.metadata ?? {})
                .sort(([first], [second]) =>
                  first === 'Title' ? -1 : second === 'Title' ? 1 :
                    first === 'Artist' ? -1 : second === 'Artist' ? 1 :
                      compareMetadataValues(first, second),
                )
                .map(([field, value]) => (
                  <View key={field} style={styles.metadataRow}>
                    <Text style={styles.metadataLabel}>{field}</Text>
                    <Text selectable style={styles.metadataValue}>{value}</Text>
                  </View>
                ))}
                {(detailsTrack?.lyrics || detailsTrack?.metadata?.Lyrics) && (
                  <View style={styles.metadataRow}>
                    <Text style={styles.metadataLabel}>Lyrics</Text>
                    <Text selectable style={styles.metadataValue}>
                      {detailsTrack.lyrics ?? detailsTrack.metadata?.Lyrics}
                    </Text>
                  </View>
                )}
              {detailsTrack?.aiAnalyzedAt !== undefined && (
                <View style={styles.metadataRow}>
                  <Text style={styles.metadataLabel}>AI tags</Text>
                  <Text selectable style={styles.metadataValue}>
                    {detailsTrack.aiError
                      ? 'Could not analyze this audio file.'
                      : detailsTrack.aiTags?.length
                        ? detailsTrack.aiTags
                            .map(({ category, label }) => `${category}: ${label}`)
                            .join(' · ')
                        : 'No confident tags found.'}
                  </Text>
                </View>
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={() => setPlaylistTrack(null)}
        transparent
        visible={playlistTrack !== null}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setPlaylistTrack(null)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={styles.detailsSheet}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>PLAYLISTS</Text>
                <Text numberOfLines={1} style={styles.detailsTitle}>
                  {playlistTrack?.title}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close playlist manager"
                onPress={() => setPlaylistTrack(null)}
                hitSlop={10}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !playlistsReady }}
              disabled={!playlistsReady}
              onPress={() =>
                playlistTrack && openPlaylistEditor(undefined, playlistTrack.id)
              }
              style={styles.createPlaylistRow}
            >
              <Text style={styles.playlistAddText}>＋</Text>
              <Text style={styles.createPlaylistText}>Create playlist with this song</Text>
            </Pressable>
            <ScrollView
              contentContainerStyle={styles.detailsList}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {playlists.every((playlist) => playlist.generatedByAi) ? (
                <Text style={styles.playlistEmptyHint}>
                  Create a playlist to keep songs together. AI-generated playlists update
                  automatically.
                </Text>
              ) : (
                playlists.filter((playlist) => !playlist.generatedByAi).map((playlist) => {
                  const containsTrack = playlist.trackIds.includes(playlistTrack?.id ?? '');
                  return (
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: containsTrack }}
                      key={playlist.id}
                      onPress={() => {
                        if (playlistTrack) {
                          void togglePlaylistTrack(playlist, playlistTrack, Date.now());
                        }
                      }}
                      style={styles.playlistChoice}
                    >
                      <View style={styles.playlistChoiceCopy}>
                        <Text numberOfLines={1} style={styles.playlistChoiceName}>
                          {playlist.name}
                        </Text>
                        <Text style={styles.playlistChoiceCount}>
                          {playlist.trackIds.length} {playlist.trackIds.length === 1 ? 'song' : 'songs'}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.playlistCheckbox,
                          containsTrack && styles.playlistCheckboxSelected,
                        ]}
                      >
                        {containsTrack && <Text style={styles.playlistCheckboxMark}>✓</Text>}
                      </View>
                    </Pressable>
                  );
                })
              )}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="fade"
        onRequestClose={() => setIsMetadataEditorOpen(false)}
        transparent
        visible={isMetadataEditorOpen}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setIsMetadataEditorOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={[styles.detailsSheet, styles.playlistEditorSheet]}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>TRACK METADATA</Text>
                <Text numberOfLines={1} style={styles.detailsTitle}>Library metadata</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel metadata editing"
                onPress={() => setIsMetadataEditorOpen(false)}
                hitSlop={10}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.playlistEditorContent}>
              {([
                ['title', 'Title'],
                ['artist', 'Artist'],
                ['album', 'Album'],
                ['albumArtist', 'Album artist'],
                ['composer', 'Composer'],
                ['genre', 'Genre'],
                ['year', 'Year'],
                ['bpm', 'BPM'],
                ['trackNumber', 'Track number'],
                ['discNumber', 'Disc number'],
                ['comments', 'Comments'],
              ] as const).map(([field, label]) => (
                <TextInput
                  accessibilityLabel={label}
                  key={field}
                  keyboardType={
                    field === 'year' || field === 'bpm' ||
                    field === 'trackNumber' || field === 'discNumber'
                      ? 'number-pad'
                      : 'default'
                  }
                  maxLength={
                    field === 'title' || field === 'artist'
                      ? 120
                      : field === 'comments'
                        ? 500
                        : 180
                  }
                  onChangeText={(value) =>
                    setMetadataEditorFields((current) => ({ ...current, [field]: value }))
                  }
                  placeholder={label}
                  placeholderTextColor={COLORS.muted}
                  selectionColor={COLORS.accent}
                  style={[styles.playlistNameInput, { marginBottom: 10 }]}
                  value={metadataEditorFields[field]}
                />
              ))}
              <Text style={styles.settingsNote}>
                Changes are library-only overrides. Source embedded tags are preserved and are not rewritten by this app.
              </Text>
              <View style={styles.playlistEditorActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setIsMetadataEditorOpen(false)}
                  style={styles.playlistCancelButton}
                >
                  <Text style={styles.playlistCancelText}>CANCEL</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void saveMetadataEditor()}
                  style={styles.playlistSaveButton}
                >
                  <Text style={styles.playlistSaveText}>SAVE</Text>
                </Pressable>
              </View>
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="fade"
        onRequestClose={() => setIsPlaylistEditorOpen(false)}
        transparent
        visible={isPlaylistEditorOpen}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setIsPlaylistEditorOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={[styles.detailsSheet, styles.playlistEditorSheet]}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>
                  {playlistEditorId ? 'EDIT PLAYLIST' : 'NEW PLAYLIST'}
                </Text>
                <Text style={styles.detailsTitle}>
                  {playlistEditorId ? 'Rename playlist' : 'Create a playlist'}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel playlist editing"
                onPress={() => setIsPlaylistEditorOpen(false)}
                hitSlop={10}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <View style={styles.playlistEditorContent}>
              <TextInput
                accessibilityLabel="Playlist name"
                autoCapitalize="sentences"
                maxLength={60}
                onChangeText={(name) => {
                  setPlaylistName(name);
                  setPlaylistFormError('');
                }}
                onSubmitEditing={() => void savePlaylistEditor()}
                placeholder="Playlist name"
                placeholderTextColor={COLORS.muted}
                returnKeyType="done"
                selectionColor={COLORS.accent}
                style={styles.playlistNameInput}
                value={playlistName}
              />
              {playlistFormError.length > 0 && (
                <Text accessibilityRole="alert" style={styles.playlistFormError}>
                  {playlistFormError}
                </Text>
              )}
              <View style={styles.playlistEditorActions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setIsPlaylistEditorOpen(false)}
                  style={styles.playlistCancelButton}
                >
                  <Text style={styles.playlistCancelText}>CANCEL</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void savePlaylistEditor()}
                  style={styles.playlistSaveButton}
                >
                  <Text style={styles.playlistSaveText}>
                    {playlistEditorId ? 'SAVE' : 'CREATE'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
      <Modal
        animationType="slide"
        onRequestClose={() => setIsSleepTimerOpen(false)}
        transparent
        visible={isSleepTimerOpen}
      >
        <View style={styles.detailsBackdrop}>
          <Pressable
            accessible={false}
            onPress={() => setIsSleepTimerOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView style={[styles.detailsSheet, styles.trackOptionsSheet]}>
            <View style={styles.detailsHeader}>
              <View style={styles.detailsHeading}>
                <Text style={styles.eyebrow}>PLAYBACK</Text>
                <Text style={styles.detailsTitle}>Sleep timer</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close sleep timer"
                onPress={() => setIsSleepTimerOpen(false)}
                hitSlop={10}
              >
                <Text style={styles.detailsClose}>×</Text>
              </Pressable>
            </View>
            <View style={styles.trackOptionsList}>
              {[0, 15, 30, 45, 60].map((minutes) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: sleepTimerMinutes === minutes }}
                  key={minutes}
                  onPress={() => {
                    setSleepTimerMinutes(minutes);
                    const endAt = minutes > 0 ? Date.now() + minutes * 60_000 : null;
                    setSleepTimerEndsAt(endAt);
                    setSleepTimerRemainingMinutes(minutes);
                    if (endAt === null) {
                      void AsyncStorage.removeItem(SLEEP_TIMER_KEY).catch(() => undefined);
                    }
                    setNotice(
                      minutes > 0
                        ? `Sleep timer set for ${minutes} minutes.`
                        : 'Sleep timer canceled.',
                    );
                    setIsSleepTimerOpen(false);
                  }}
                  style={styles.trackOption}
                >
                  <Text style={styles.trackOptionText}>
                    {minutes === 0 ? 'Off' : `${minutes} minutes`}
                  </Text>
                </Pressable>
              ))}
            </View>
          </SafeAreaView>
        </View>
      </Modal>
      <EqualizerSheet
        light={isLightTheme}
        onChange={changeEqualizerSettings}
        onClose={() => setIsEqualizerOpen(false)}
        settings={equalizerSettings}
        visible={isEqualizerOpen}
      />
    </SafeAreaView>
  );
}

function createStyles(COLORS: ThemeColors, isLight: boolean) {
  return StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  libraryBlurTarget: {
    flex: 1,
  },
  hiddenTab: {
    display: 'none',
  },
  listContent: {
    paddingHorizontal: 22,
  },
  settingsContent: {
    paddingHorizontal: 22,
  },
  audioHost: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
  },
  queueSheet: {
    maxHeight: '88%',
    minHeight: 320,
  },
  queueHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  queueAddButton: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: COLORS.selectedSurface,
    borderWidth: 1,
    borderColor: COLORS.selectedBorder,
  },
  queueAddButtonText: {
    color: COLORS.accent,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  queueList: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 7,
  },
  queueRow: {
    minHeight: 58,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: COLORS.rowSurface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  queueRowDragging: {
    backgroundColor: COLORS.selectedSurface,
    borderWidth: 1,
    borderColor: COLORS.selectedBorder,
  },
  queueHint: {
    color: COLORS.muted,
    fontSize: 9,
    marginTop: 1,
  },
  queueDragHandle: {
    width: 28,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueDragGlyph: {
    color: COLORS.secondaryText,
    fontSize: 22,
    lineHeight: 24,
    fontWeight: '700',
  },
  queueTrackCopy: {
    flex: 1,
    minWidth: 0,
  },
  queueTrackTitle: {
    color: COLORS.primaryText,
    fontSize: 11,
    fontWeight: '700',
  },
  queueTrackArtist: {
    color: COLORS.secondaryText,
    fontSize: 9,
    marginTop: 4,
  },
  queueActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  queueActionButton: {
    width: 30,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  settingsTopBar: {
    justifyContent: 'flex-start',
    gap: 18,
  },
  screenBackButton: {
    minHeight: 40,
    justifyContent: 'center',
    paddingRight: 4,
  },
  screenBackText: {
    color: COLORS.accent,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  themeToggle: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: 18,
    backgroundColor: COLORS.controlSurface,
    borderWidth: 1,
    borderColor: COLORS.controlBorder,
  },
  themeToggleIcon: {
    color: COLORS.accent,
    fontSize: 15,
    lineHeight: 18,
  },
  themeToggleText: {
    color: COLORS.primaryText,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  themeSwatch: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  themeSwatchSelected: {
    borderColor: COLORS.primaryText,
  },
  themeSwatchText: {
    color: COLORS.ink,
    fontSize: 12,
    fontWeight: '900',
  },
  settingsHeading: {
    marginTop: 20,
    marginBottom: 17,
  },
  settingsCard: {
    borderRadius: 22,
  },
  settingsCardContent: {
    padding: 18,
  },
  settingRow: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
  },
  settingCopy: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  settingTitle: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: '700',
  },
  settingDescription: {
    color: COLORS.secondaryText,
    fontSize: 10,
    lineHeight: 15,
  },
  settingsDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.controlBorder,
    marginVertical: 13,
  },
  settingSwitch: {
    width: 44,
    height: 26,
    padding: 3,
    justifyContent: 'center',
    borderRadius: 13,
    backgroundColor: COLORS.controlBorder,
  },
  settingSwitchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: COLORS.primaryText,
  },
  settingsNote: {
    color: COLORS.muted,
    fontSize: 9,
    lineHeight: 14,
    marginTop: -4,
  },
  aiRetryButton: {
    alignSelf: 'flex-start',
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: COLORS.selectedSurface,
  },
  aiRetryButtonText: {
    color: COLORS.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  brandLockup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brandIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.accent,
  },
  brandIconText: {
    color: COLORS.ink,
    fontSize: 17,
    fontWeight: '900',
  },
  brandName: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 2,
  },
  eyebrow: {
    color: COLORS.accent,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 2,
  },
  buttonPressed: {
    opacity: 0.82,
    transform: [{ scale: 0.99 }],
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  navigationBar: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 540,
    borderRadius: 23,
  },
  navigationBarContent: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 4,
  },
  browseMenu: {
    borderRadius: 19,
  },
  browseMenuContent: {
    padding: 8,
    gap: 3,
  },
  settingsImportCard: {
    marginTop: 14,
  },
  addMenuOption: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  addMenuOptionText: {
    color: COLORS.primaryText,
    fontSize: 12,
    fontWeight: '600',
  },
  addMenuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: COLORS.controlBorder,
    marginHorizontal: 12,
    marginVertical: 3,
  },
  addMenuStatus: {
    color: COLORS.secondaryText,
    fontSize: 10,
    paddingHorizontal: 12,
    paddingBottom: 3,
  },
  scanButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  browseTab: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: 18,
  },
  browseTabSelected: {
    backgroundColor: COLORS.selectedSurface,
  },
  browseTabText: {
    color: COLORS.dockText,
    fontSize: 8,
    fontWeight: '700',
  },
  browseTabTextSelected: {
    color: COLORS.dockSelectedText,
  },
  libraryHeading: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    marginTop: 20,
    marginBottom: 17,
  },
  groupBack: {
    marginBottom: 8,
  },
  groupBackText: {
    color: COLORS.accent,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  sectionTitle: {
    color: COLORS.primaryText,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.8,
    marginTop: 6,
  },
  songCount: {
    alignItems: 'flex-end',
  },
  libraryHeadingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  shuffleButton: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 17,
    backgroundColor: COLORS.selectedSurface,
    borderWidth: 1,
    borderColor: COLORS.selectedBorder,
  },
  shuffleButtonText: {
    color: COLORS.accent,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  newPlaylistButton: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 17,
    backgroundColor: COLORS.selectedSurface,
    borderWidth: 1,
    borderColor: COLORS.selectedBorder,
  },
  newPlaylistButtonText: {
    color: COLORS.accent,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  songCountNumber: {
    color: COLORS.primaryText,
    fontSize: 18,
    fontWeight: '700',
  },
  songCountLabel: {
    color: COLORS.muted,
    fontSize: 8,
    letterSpacing: 1.3,
    marginTop: 2,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: -7,
    marginBottom: 12,
    marginHorizontal: -22,
  },
  sortLabel: {
    color: COLORS.muted,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 1.1,
    paddingLeft: 22,
    paddingRight: 9,
  },
  sortOptions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingRight: 22,
  },
  sortOptionsScroller: {
    flex: 1,
    minWidth: 0,
  },
  sortDirectionButton: {
    minHeight: 29,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginRight: 12,
    paddingHorizontal: 9,
    borderRadius: 15,
    backgroundColor: COLORS.selectedSurface,
    borderWidth: 1,
    borderColor: COLORS.selectedBorder,
  },
  sortDirectionArrow: {
    color: COLORS.accent,
    fontSize: 13,
    fontWeight: '800',
  },
  sortDirectionText: {
    color: COLORS.accent,
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  sortChip: {
    minHeight: 29,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 15,
    backgroundColor: COLORS.controlSurface,
    borderWidth: 1,
    borderColor: COLORS.controlBorder,
  },
  sortChipSelected: {
    backgroundColor: COLORS.selectedSurface,
    borderColor: COLORS.selectedBorder,
  },
  sortChipPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.96 }],
  },
  sortChipText: {
    color: COLORS.secondaryText,
    fontSize: 9,
    fontWeight: '700',
  },
  sortChipTextSelected: {
    color: COLORS.accent,
  },
  searchBox: {
    height: 44,
    borderRadius: 12,
    marginBottom: 10,
  },
  searchBoxContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    height: '100%',
  },
  searchIcon: {
    color: COLORS.secondaryText,
    fontSize: 23,
    marginRight: 8,
    marginTop: -4,
  },
  searchInput: {
    flex: 1,
    color: COLORS.primaryText,
    fontSize: 12,
    paddingVertical: 0,
  },
  clearSearch: {
    color: COLORS.secondaryText,
    fontSize: 22,
    paddingLeft: 8,
  },
  filterChips: {
    flexDirection: 'row',
    gap: 7,
    paddingBottom: 10,
  },
  filterChip: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.controlSurface,
    borderWidth: 1,
    borderColor: COLORS.controlBorder,
  },
  filterChipSelected: {
    backgroundColor: COLORS.selectedSurface,
    borderColor: COLORS.selectedBorder,
  },
  filterChipText: {
    color: COLORS.secondaryText,
    fontSize: 9,
    fontWeight: '800',
  },
  filterChipTextSelected: {
    color: COLORS.accent,
  },
  noticeGlass: {
    borderRadius: 12,
    marginBottom: 9,
  },
  notice: {
    minHeight: 38,
  },
  noticeContent: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
  },
  noticeText: {
    flex: 1,
    color: COLORS.noticeText,
    fontSize: 11,
    lineHeight: 16,
  },
  noticeClose: {
    color: COLORS.secondaryText,
    fontSize: 20,
    marginLeft: 8,
  },
  trackCard: {
    borderRadius: 17,
    marginBottom: 8,
  },
  trackRow: {
    minHeight: 70,
    paddingHorizontal: 10,
    backgroundColor: COLORS.rowSurface,
    flexDirection: 'row',
    alignItems: 'center',
  },
  trackMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  trackNumber: {
    width: 25,
    color: COLORS.muted,
    fontSize: 10,
    fontWeight: '600',
  },
  artwork: {
    borderRadius: 13,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artworkOrb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: COLORS.artworkOrb,
    left: -8,
    top: -12,
  },
  artworkNote: {
    color: COLORS.artworkNote,
    fontWeight: '900',
    marginTop: -3,
  },
  trackInfo: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
    marginRight: 6,
  },
  trackTitle: {
    color: COLORS.primaryText,
    fontSize: 12,
    fontWeight: '700',
  },
  activeTrackTitle: {
    color: COLORS.accent,
  },
  trackArtist: {
    color: COLORS.secondaryText,
    fontSize: 10,
    marginTop: 5,
  },
  trackTag: {
    color: COLORS.muted,
    fontSize: 7,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  groupArrow: {
    color: COLORS.secondaryText,
    fontSize: 25,
    lineHeight: 28,
    marginLeft: 8,
  },
  groupCount: {
    position: 'absolute',
    top: 8,
    right: 12,
    color: COLORS.muted,
    fontSize: 8,
    fontWeight: '700',
  },
  removeButton: {
    width: 28,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  trackOptionsButton: {
    width: 36,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
  trackOptionsIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  trackOptionsDot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: COLORS.secondaryText,
  },
  playlistAddText: {
    color: COLORS.accent,
    fontSize: 21,
    lineHeight: 24,
    fontWeight: '500',
  },
  queueAddGlyph: {
    color: COLORS.accent,
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '700',
  },
  groupQueueButton: {
    width: 28,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 3,
  },
  playlistManageButton: {
    width: 30,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 2,
  },
  playlistManageText: {
    color: COLORS.secondaryText,
    fontSize: 17,
  },
  removeButtonText: {
    color: COLORS.muted,
    fontSize: 20,
    lineHeight: 22,
  },
  detailsBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: COLORS.backdrop,
  },
  detailsSheet: {
    maxHeight: '82%',
    minHeight: 280,
    backgroundColor: COLORS.sheet,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: 1,
    borderColor: COLORS.controlBorder,
    overflow: 'hidden',
  },
  trackOptionsSheet: {
    minHeight: 0,
  },
  trackOptionsList: {
    padding: 14,
    gap: 8,
  },
  trackOption: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 15,
    borderRadius: 13,
    backgroundColor: COLORS.controlSurface,
  },
  trackOptionText: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: '600',
  },
  trackOptionDestructive: {
    backgroundColor: 'transparent',
  },
  trackOptionDestructiveText: {
    color: COLORS.error,
    fontSize: 13,
    fontWeight: '600',
  },
  detailsHeader: {
    minHeight: 76,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  detailsHeading: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  detailsTitle: {
    color: COLORS.primaryText,
    fontSize: 17,
    fontWeight: '700',
  },
  detailsClose: {
    color: COLORS.secondaryText,
    fontSize: 27,
    marginLeft: 12,
  },
  detailsList: {
    paddingHorizontal: 22,
    paddingBottom: 24,
  },
  createPlaylistRow: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 22,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  createPlaylistText: {
    color: COLORS.primaryText,
    fontSize: 12,
    fontWeight: '700',
  },
  playlistEmptyHint: {
    color: COLORS.secondaryText,
    fontSize: 11,
    paddingVertical: 18,
  },
  playlistChoice: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.controlBorder,
  },
  playlistChoiceCopy: {
    flex: 1,
    minWidth: 0,
    gap: 5,
    paddingRight: 12,
  },
  playlistChoiceName: {
    color: COLORS.primaryText,
    fontSize: 12,
    fontWeight: '700',
  },
  playlistChoiceCount: {
    color: COLORS.muted,
    fontSize: 9,
  },
  playlistCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: COLORS.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistCheckboxSelected: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  playlistCheckboxMark: {
    color: COLORS.ink,
    fontSize: 14,
    fontWeight: '900',
  },
  playlistEditorSheet: {
    minHeight: 260,
  },
  playlistEditorContent: {
    paddingHorizontal: 22,
    paddingVertical: 20,
  },
  playlistNameInput: {
    height: 48,
    color: COLORS.primaryText,
    fontSize: 14,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.controlSurface,
  },
  playlistFormError: {
    color: COLORS.error,
    fontSize: 10,
    marginTop: 8,
  },
  playlistEditorActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  playlistCancelButton: {
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  playlistCancelText: {
    color: COLORS.secondaryText,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1,
  },
  playlistSaveButton: {
    minHeight: 42,
    minWidth: 92,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderRadius: 13,
    backgroundColor: COLORS.accent,
  },
  playlistSaveText: {
    color: COLORS.ink,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  metadataRow: {
    minHeight: 48,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.controlBorder,
    gap: 5,
  },
  metadataLabel: {
    color: COLORS.muted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  metadataValue: {
    color: COLORS.primaryText,
    fontSize: 12,
    lineHeight: 18,
  },
  emptyState: {
    minHeight: 205,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 30,
  },
  emptyArtwork: {
    height: 58,
    width: 58,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceRaised,
    marginBottom: 16,
  },
  emptyNote: {
    color: COLORS.accent,
    fontSize: 28,
    fontWeight: '800',
  },
  emptyTitle: {
    color: COLORS.primaryText,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyCaption: {
    color: COLORS.secondaryText,
    fontSize: 11,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 7,
  },
  emptyCreateButton: {
    minHeight: 42,
    justifyContent: 'center',
    paddingHorizontal: 17,
    marginTop: 17,
    borderRadius: 14,
    backgroundColor: COLORS.selectedSurface,
    borderWidth: 1,
    borderColor: COLORS.selectedBorder,
  },
  bottomDock: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 0,
  },
  dockContent: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 540,
    gap: 8,
  },
  miniPlayerGlass: {
    borderRadius: 16,
  },
  miniPlayerContent: {
    minHeight: 58,
  },
  miniPlayer: {
    minHeight: 58,
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  miniInfo: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  miniTitle: {
    color: COLORS.primaryText,
    fontSize: 11,
    fontWeight: '700',
  },
  miniArtist: {
    color: COLORS.secondaryText,
    fontSize: 9,
    marginBottom: 4,
  },
  progressTrack: {
    height: 4,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: COLORS.border,
    justifyContent: 'center',
  },
  progressTrackCompact: {
    height: 2,
  },
  progressFill: {
    height: '100%',
    borderRadius: 5,
    backgroundColor: COLORS.accent,
  },
  seekSlider: {
    width: '100%',
    height: 34,
    marginVertical: -8,
  },
  miniPlayButton: {
    height: 39,
    width: 39,
    borderRadius: 14,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniSkipButton: {
    height: 39,
    width: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniSkipGlyph: {
    color: COLORS.primaryText,
    fontSize: 13,
    fontWeight: '700',
  },
  playerScreen: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  playerTopBar: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
  },
  closePlayer: {
    color: COLORS.primaryText,
    fontSize: 29,
    fontWeight: '300',
    paddingHorizontal: 4,
  },
  playerTopCopy: {
    alignItems: 'center',
    gap: 5,
  },
  playerTopActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  queueButton: {
    height: 36,
    minWidth: 42,
    paddingHorizontal: 7,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: COLORS.controlBorder,
    backgroundColor: COLORS.controlSurface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  queueButtonCount: {
    color: COLORS.accent,
    fontSize: 9,
    fontWeight: '800',
  },
  playerTopTitle: {
    color: COLORS.secondaryText,
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  equalizerButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: COLORS.surfaceRaised,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  equalizerButtonIcon: {
    color: COLORS.accent,
    fontSize: 23,
    lineHeight: 25,
    fontWeight: '700',
  },
  playerContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 30,
    paddingTop: 20,
    paddingBottom: 32,
  },
  artworkFrame: {
    borderRadius: 29,
    padding: 8,
    shadowColor: COLORS.accent,
    shadowOpacity: 0.16,
    shadowRadius: 30,
    shadowOffset: { width: 0, height: 14 },
    elevation: 7,
  },
  artworkFrameContent: {
    borderRadius: 21,
    overflow: 'hidden',
  },
  nowPlayingInfo: {
    width: '100%',
    marginTop: 31,
  },
  nowPlayingTitle: {
    color: COLORS.primaryText,
    fontSize: 25,
    lineHeight: 30,
    fontWeight: '700',
    letterSpacing: -0.7,
    textAlign: 'center',
  },
  nowPlayingArtist: {
    color: COLORS.secondaryText,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
  },
  progressGlass: {
    width: '100%',
    borderRadius: 17,
    marginTop: 24,
  },
  playerProgress: {
    padding: 15,
  },
  volumeControl: {
    width: '100%',
    height: 38,
    marginTop: 9,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  volumeIcon: {
    width: 18,
    textAlign: 'center',
    color: COLORS.secondaryText,
    fontSize: 18,
    fontWeight: '700',
  },
  volumeSlider: {
    flex: 1,
    height: 34,
  },
  volumeValue: {
    width: 38,
    textAlign: 'right',
    color: COLORS.secondaryText,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  timeText: {
    color: COLORS.muted,
    fontSize: 9,
    fontVariant: ['tabular-nums'],
  },
  controlsGlass: {
    width: '100%',
    borderRadius: 26,
    marginTop: 17,
  },
  controls: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 12,
  },
  sideControl: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlGlyph: {
    color: COLORS.secondaryText,
    fontSize: 20,
  },
  selectedControl: {
    color: COLORS.accent,
  },
  skipButton: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipGlyph: {
    color: COLORS.primaryText,
    fontSize: 20,
    fontWeight: '700',
  },
  mainPlayButton: {
    width: 52,
    height: 52,
    borderRadius: 18,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainPlayGlyph: {
    color: COLORS.ink,
    fontSize: 22,
    fontWeight: '900',
  },
  playerFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 35,
  },
  localFileGlyph: {
    color: COLORS.accent,
    fontSize: 11,
  },
  localFileText: {
    color: COLORS.muted,
    fontSize: 8,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  });
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MusicPlayer />
    </SafeAreaProvider>
  );
}
