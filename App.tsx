import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { BlurTargetView } from 'expo-blur';
import { Directory, File, Paths } from 'expo-file-system';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import { StatusBar } from 'expo-status-bar';
import Slider from '@react-native-community/slider';
import {
  Audio,
  AudioManager,
  AudioContext,
  PlaybackNotificationManager,
  type AudioTagHandle,
  type BiquadFilterNode,
  type GainNode,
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
  Keyboard,
  LayoutAnimation,
  Modal,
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
import { MUSIC_AI_ANALYSIS_VERSION } from './musicAiTypes';
import { THEME_COLORS, type ThemeColors, type ThemeMode } from './theme';
import { withTimeout } from './src/withTimeout';
import reviewHelpers from './reviewHelpers.cjs';
import {
  type BrowseMode,
  type CollectionMode,
  type CustomEqualizerPreset,
  type ImportAudioAsset,
  type LibraryGroup,
  type LibraryListItem,
  type Playlist,
  type SortMode,
  type Track,
  type TrackBookmark,
} from './src/musicTypes';
import {
  compareMetadataValues,
  compareSortValues,
  epochTime,
  errorMessage,
  findActiveLrcIndex,
  formatTime,
  getTrackArtworkUri,
  groupDetails,
  groupSortValue,
  insertTrackNextInQueue,
  isAudioAsset,
  isPickerCancelled,
  isPlaylist,
  isTrack,
  isTrackBookmark,
  matchM3uLibraryEntryDetailed,
  monotonicWallTime,
  normalizeAbLoopBounds,
  normalizeImportedFileName,
  parseLocalDayTimestamp,
  parseLrcLyrics,
  replayGainToLinear,
  sanitizeMetadataOverrides,
  shuffleTracks,
  trackDetails,
  trackSortValue,
} from './src/musicUtils';
import {
  PLAYBACK_SESSION_VERSION,
  buildPlaybackNotificationPayload,
  computeEffectiveTrackVolume,
  nextAvailableQueueIndex,
  resolveErrorFallbackQueue,
  resolveNotificationNavigationFlags,
  resolveSessionRestore,
  shouldDeferZeroStatusDuringRestore,
} from './src/playbackState';
import {
  DockIcon,
  type DockIconName,
} from './src/components/DockIcon';
import {
  Artwork,
  AudioStatusBridge,
  ProgressBar,
  QueueDragHandle,
} from './src/components/PlaybackPrimitives';
import { QueueSheet } from './src/components/QueueSheet';
import { NowPlayingSheet } from './src/components/NowPlayingSheet';
import {
  SleepTimerSheet,
  TrackDetailsSheet,
  TrackOptionsSheet,
} from './src/components/TrackSheets';
import { LibraryHeader } from './src/components/LibraryHeader';
import { AudioHost } from './src/components/AudioHost';
import { BottomDock } from './src/components/BottomDock';
import {
  fallbackTrackMetadata,
  readTrackMetadata,
  TRACK_METADATA_VERSION,
} from './src/audioMetadata';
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
  saveWebCustomArtwork,
  webTrackUri,
  webArtworkUri,
  webCustomArtworkUri,
} from './webAudioLibrary';

const LIBRARY_KEY = 'soundroom.library.v1';
const MUSIC_LIBRARY_SCHEMA_KEY = 'soundroom.library-schema.v1';
const MUSIC_LIBRARY_SCHEMA_VERSION = 1;
const PLAYLISTS_KEY = 'soundroom.playlists.v1';
const EQUALIZER_KEY = 'soundroom.equalizer.v1';
const CUSTOM_EQ_PRESETS_KEY = 'soundroom.eq-presets.v1';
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
const MUSIC_FOLDER = 'soundroom-audio';
const ARTWORK_FOLDER = 'soundroom-artwork';
const MUSIC_SCAN_BATCH_SIZE = 4;
const DIRECTORY_ENTRY_BATCH_SIZE = 32;
const METADATA_ENRICH_BATCH_SIZE = 2;

const yieldToUi = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

function effectiveTrackVolume(
  baseVolume: number,
  track: Track | null | undefined,
  replayGainEnabled: boolean,
): number {
  const clamped = Math.max(0, Math.min(1, baseVolume));
  if (Platform.OS !== 'web' || !replayGainEnabled) return clamped;
  return Math.min(clamped, computeEffectiveTrackVolume(clamped, track, replayGainEnabled));
}

function extractAudioEntryAsset(entry: File): ImportAudioAsset | null {
  let mimeType: string | undefined;
  let rawName = '';
  let entryUri = '';
  try {
    entryUri = entry.uri;
    rawName = entry.name;
  } catch {
    return null;
  }
  try {
    mimeType = entry.type || undefined;
  } catch {
    mimeType = undefined;
  }
  const name = normalizeImportedFileName(rawName, mimeType);
  if (!isAudioAsset({ name, mimeType })) return null;
  return {
    name,
    uri: entryUri,
    sourceUri: entryUri,
    mimeType,
  };
}

async function copySourceFileToDestination(sourceUri: string, destination: File): Promise<void> {
  if (!sourceUri.includes('#')) {
    try {
      const sourceFile = new File(sourceUri);
      await sourceFile.copy(destination);
      return;
    } catch {
      if (destination.exists) {
        try {
          destination.delete();
        } catch {
          // Best-effort cleanup before legacy fallback copy.
        }
      }
      // Fall back to legacy ContentResolver/stream copy when SAF metadata is incomplete.
    }
  }
  await FileSystemLegacy.copyAsync({
    from: sourceUri,
    to: destination.uri,
  });
}

type DirectoryScanEntry =
  | { entry: File | Directory }
  | { error: string };

function buildTrackSourceIndex(tracks: Track[]) {
  const knownSourceUris = new Set<string>();
  const tracksBySourceUri = new Map<string, Track>();
  for (const track of tracks) {
    if (track.sourceUri) {
      knownSourceUris.add(track.sourceUri);
      tracksBySourceUri.set(track.sourceUri, track);
    }
    if (track.uri) knownSourceUris.add(track.uri);
  }
  return { knownSourceUris, tracksBySourceUri };
}

async function* listDirectoryEntries(
  directory: Directory,
): AsyncGenerator<DirectoryScanEntry> {
  await yieldToUi();
  if (Platform.OS === 'android' && directory.uri.startsWith('content://')) {
    try {
      const childUris = await withTimeout(
        FileSystemLegacy.StorageAccessFramework.readDirectoryAsync(directory.uri),
        15_000,
        'Reading folder contents timed out.',
      );
      for (let offset = 0; offset < childUris.length; offset += DIRECTORY_ENTRY_BATCH_SIZE) {
        for (const uri of childUris.slice(offset, offset + DIRECTORY_ENTRY_BATCH_SIZE)) {
          try {
            let info: { exists: boolean; isDirectory?: boolean } | null = null;
            try {
              info = await FileSystemLegacy.getInfoAsync(uri);
            } catch {
              info = null;
            }
            if (info?.exists && info.isDirectory) {
              yield { entry: new Directory(uri) };
            } else if (info?.exists && !info.isDirectory) {
              yield { entry: new File(uri) };
            } else {
              let isDirectory = false;
              try {
                await FileSystemLegacy.StorageAccessFramework.readDirectoryAsync(uri);
                isDirectory = true;
              } catch {
                isDirectory = false;
              }
              yield { entry: isDirectory ? new Directory(uri) : new File(uri) };
            }
          } catch (entryError) {
            yield { error: errorMessage(entryError) };
          }
          await yieldToUi();
        }
      }
      return;
    } catch (safError) {
      if (safError instanceof Error && safError.message.includes('timed out')) {
        yield { error: errorMessage(safError) };
        return;
      }
      // Fall through to Directory.list() below if StorageAccessFramework fails.
      console.warn(`SAF directory listing fallback failed: ${errorMessage(safError)}`);
    }
  }

  try {
    const entries = directory.list();
    for (let offset = 0; offset < entries.length; offset += DIRECTORY_ENTRY_BATCH_SIZE) {
      for (const entry of entries.slice(offset, offset + DIRECTORY_ENTRY_BATCH_SIZE)) {
        yield { entry };
      }
      await yieldToUi();
    }
    return;
  } catch (error) {
    yield { error: errorMessage(error) };
  }
}

function formatMetadataScanWarning(failures: number, firstError: string): string {
  if (failures === 0) return '';
  return ` Tags could not be read for ${failures} ${
    failures === 1 ? 'file' : 'files'
  }; filename details were used${firstError ? ` (${firstError})` : ''}.`;
}

function formatDirectoryScanWarning(failures: number, firstError: string): string {
  if (failures === 0) return '';
  return ` ${failures} folder item${failures === 1 ? '' : 's'} could not be inspected${
    firstError ? ` (${firstError})` : ''
  }.`;
}

function formatMetadataPersistenceWarning(error: string): string {
  return error ? ` Audio details could not be saved: ${error}.` : '';
}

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

function pickWebAudioFolder(): Promise<ImportAudioAsset[] | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.style.display = 'none';
    input.setAttribute('webkitdirectory', '');

    if (!('webkitdirectory' in input)) {
      reject(new Error('Folder selection is not supported by this browser.'));
      return;
    }

    document.body.appendChild(input);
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
const LISTENING_FLUSH_INTERVAL_SECONDS = 30;
function MusicPlayer() {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const isTvDevice = Platform.isTV;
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
  const activeAudioSlotRef = useRef<'a' | 'b'>('a');
  const [incomingTrack, setIncomingTrack] = useState<Track | null>(null);
  const incomingTrackRef = useRef<Track | null>(null);
  const incomingSlotLoadedTrackIdRef = useRef<string | null>(null);
  const interruptedPlaybackRef = useRef(false);
  const currentTrackIdRef = useRef<string | null>(null);
  const currentTrackRef = useRef<Track | null>(null);
  const playbackCurrentTimeRef = useRef(0);
  const playbackDurationRef = useRef(0);
  const playbackPlayingRef = useRef(false);
  const lastNotifiedDurationRef = useRef(0);
  const volumeChangeVersion = useRef(0);
  const aiAnalysisEffectRunRef = useRef(0);
  const seekHoldIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const seekHoldActiveRef = useRef(false);
  const seekHoldPositionRef = useRef(0);
  const libraryBlurTarget = useRef<ComponentRef<typeof View> | null>(null);
  const equalizerSourceA = useRef<MediaElementAudioSourceNode | null>(null);
  const equalizerSourceB = useRef<MediaElementAudioSourceNode | null>(null);
  const equalizerElementA = useRef<AudioTagHandle | null>(null);
  const equalizerElementB = useRef<AudioTagHandle | null>(null);
  const equalizerPreampGainRef = useRef<GainNode | null>(null);
  const equalizerFilters = useRef<BiquadFilterNode[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const playlistsRef = useRef<Playlist[]>([]);
  const [playlistsReady, setPlaylistsReady] = useState(false);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [playbackQueue, setPlaybackQueue] = useState<Track[]>([]);
  const playbackQueueRef = useRef<Track[]>([]);
  const restoredPositionRef = useRef<number | null>(null);
  const restorePlayOnLoadRef = useRef(false);
  const [playerVolume, setPlayerVolume] = useState(1);
  const playerVolumeRef = useRef(1);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const playbackSpeedRef = useRef(1);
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
  const isImportingRef = useRef(false);
  const importPickerActiveRef = useRef(false);
  const [importProgress, setImportProgress] = useState<{
    processed: number;
    total: number | null;
    label: string;
  } | null>(null);
  const [dropFolderUri, setDropFolderUri] = useState<string | null>(null);
  const [dropFolderReady, setDropFolderReady] = useState(false);
  const [ignoredDropSources, setIgnoredDropSources] = useState<string[]>([]);
  const [resolvingDuplicateGroupKeys, setResolvingDuplicateGroupKeys] = useState<Set<string>>(
    () => new Set(),
  );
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
  const [isIptvTab, setIsIptvTab] = useState(isTvDevice);
  const [hasVisitedIptvTab, setHasVisitedIptvTab] = useState(isTvDevice);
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
  const [customEqPresets, setCustomEqPresets] = useState<CustomEqualizerPreset[]>([]);
  const [customEqPresetsLoaded, setCustomEqPresetsLoaded] = useState(false);
  const [isShuffling, setIsShuffling] = useState(false);
  const [isRepeating, setIsRepeating] = useState(false);
  const [isRepeatAll, setIsRepeatAll] = useState(false);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState(0);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepTimerRemainingMinutes, setSleepTimerRemainingMinutes] = useState(0);
  const [stopAfterCurrentTrack, setStopAfterCurrentTrack] = useState(false);
  const stopAfterCurrentTrackRef = useRef(false);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  const [iptvSleepPauseVersion, setIptvSleepPauseVersion] = useState(0);
  const [gaplessPlayback, setGaplessPlayback] = useState(true);
  const [replayGainEnabled, setReplayGainEnabled] = useState(true);
  const replayGainEnabledRef = useRef(true);
  const [crossfadeSeconds, setCrossfadeSeconds] = useState(0);
  const [abLoop, setAbLoop] = useState<{ a: number | null; b: number | null }>({
    a: null,
    b: null,
  });
  const abLoopRef = useRef<{ a: number | null; b: number | null }>({ a: null, b: null });
  const lastAbLoopSeekAtRef = useRef(0);
  const lastAppliedRouteRef = useRef<string | null>(null);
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
  const trackSourceIndexRef = useRef(buildTrackSourceIndex([]));
  const [queueRowOffsets, setQueueRowOffsets] = useState(
    () => new Map<string, Animated.Value>(),
  );
  const manualDropFolderScanPendingRef = useRef(false);
  const cancelMusicFolderScanRef = useRef(false);
  const cancelMusicImportRef = useRef(false);
  const dropFolderScanLockRef = useRef(false);
  const dropFolderScanQueuedRef = useRef(false);
  const requestDropFolderScan = useCallback(() => {
    if (!dropFolderScanLockRef.current) {
      setDropFolderScanRequest((request) => request + 1);
    } else {
      dropFolderScanQueuedRef.current = true;
    }
  }, []);
  const ignoredDropSourcesRef = useRef<string[]>([]);
  useEffect(() => {
    ignoredDropSourcesRef.current = ignoredDropSources;
  }, [ignoredDropSources]);
  const resolvingDuplicateKeysRef = useRef(new Set<string>());
  const isPickingSystemMediaRef = useRef(false);
  const metadataQueueRef = useRef<{ track: Track; metadataFile: File | Blob }[]>([]);
  const metadataWorkerRunningRef = useRef(false);
  const notificationPermissionRequested = useRef(false);
  const notificationQueueRef = useRef(Promise.resolve());
  const notificationGenerationRef = useRef(0);
  const notificationActiveRef = useRef(false);
  const notificationControlsStateRef = useRef<{
    initialized: boolean;
    hasNext: boolean;
    hasPrevious: boolean;
  }>({ initialized: false, hasNext: false, hasPrevious: false });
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
    skipForward: (_seconds: number) => {},
    skipBackward: (_seconds: number) => {},
    stop: () => {},
    dismiss: () => {},
  });

  useEffect(() => {
    if (Platform.OS === 'android') {
      UIManager.setLayoutAnimationEnabledExperimental?.(true);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android' || !isTvDevice || !isSettingsOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setIsSettingsOpen(false);
      setIsIptvTab(true);
      return true;
    });
    return () => subscription.remove();
  }, [isSettingsOpen, isTvDevice]);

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
    trackSourceIndexRef.current = buildTrackSourceIndex(tracks);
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
    activeAudioSlotRef.current = activeAudioSlot;
  }, [activeAudioSlot]);

  useEffect(() => {
    incomingTrackRef.current = incomingTrack;
    if (!incomingTrack || incomingSlotLoadedTrackIdRef.current !== incomingTrack.id) {
      incomingSlotLoadedTrackIdRef.current = null;
    }
  }, [incomingTrack]);

  useEffect(() => {
    playerVolumeRef.current = playerVolume;
  }, [playerVolume]);

  const isRepeatAllRef = useRef(false);
  useEffect(() => {
    isRepeatAllRef.current = isRepeatAll;
  }, [isRepeatAll]);

  useEffect(() => {
    playbackSpeedRef.current = playbackSpeed;
  }, [playbackSpeed]);

  useEffect(() => {
    currentTrackRef.current = currentTrack;
  }, [currentTrack]);

  useEffect(() => {
    playbackCurrentTimeRef.current = playback.currentTime;
    playbackDurationRef.current = playback.duration;
    playbackPlayingRef.current = playback.playing;
  }, [playback]);


  useEffect(() => {
    audioRef.current =
      activeAudioSlot === 'a' ? audioRefA.current : audioRefB.current;
  }, [activeAudioSlot, currentTrack?.id, incomingTrack?.id]);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    if (!gaplessPlayback && crossfadeSeconds === 0) {
      timeout = setTimeout(() => setIncomingTrack(null), 0);
    } else if (isRepeating || stopAfterCurrentTrack || !currentTrack) {
      timeout = setTimeout(() => setIncomingTrack(null), 0);
    } else {
      const nextIndex = nextAvailableQueueIndex(
        playbackQueueRef.current,
        currentTrack.id,
        1,
        isRepeatAll,
      );
      const nextTrack =
        nextIndex >= 0 ? playbackQueueRef.current[nextIndex] : undefined;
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
  }, [
    crossfadeSeconds,
    currentTrack,
    gaplessPlayback,
    isRepeatAll,
    isRepeating,
    playbackQueue,
    stopAfterCurrentTrack,
  ]);

  const persistPlaybackSession = useCallback(() => {
    if (isLoading) return;
    void AsyncStorage.setItem(
      PLAYBACK_SESSION_KEY,
      JSON.stringify({
        version: PLAYBACK_SESSION_VERSION,
        queueTrackIds: playbackQueueRef.current.map((track) => track.id),
        currentTrackId: currentTrackRef.current?.id ?? null,
        shuffle: isShuffling,
        repeat: isRepeating,
        repeatAll: isRepeatAll,
        position: playbackCurrentTimeRef.current,
      }),
    ).catch((error: unknown) => {
      setNotice(`Could not save playback session: ${errorMessage(error)}`);
    });
  }, [isLoading, isRepeatAll, isRepeating, isShuffling]);

  useEffect(() => {
    if (isLoading) return;
    const timeout = setTimeout(() => {
      persistPlaybackSession();
    }, 250);
    return () => clearTimeout(timeout);
  }, [currentTrack?.id, isLoading, persistPlaybackSession, playback.playing, playbackQueue]);

  useEffect(() => {
    if (isLoading || !playback.playing) return;
    const interval = setInterval(() => {
      persistPlaybackSession();
    }, 10_000);
    return () => clearInterval(interval);
  }, [isLoading, persistPlaybackSession, playback.playing]);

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
          trackSourceIndexRef.current = buildTrackSourceIndex(updatedTracks);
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
        const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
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

  const cancelPendingCrossfade = useCallback(() => {
    if (crossfadeIntervalRef.current !== null) {
      clearInterval(crossfadeIntervalRef.current);
      crossfadeIntervalRef.current = null;
    }
    crossfadeTriggeredRef.current = false;
    crossfadeIncomingRef.current = false;
    incomingSlotLoadedTrackIdRef.current = null;
    incomingTrackRef.current = null;
    try {
      const inactiveSlot = activeAudioSlotRef.current === 'a'
        ? audioRefB.current
        : audioRefA.current;
      inactiveSlot?.pause();
      inactiveSlot?.setVolume(0);
    } catch {
      // Inactive slot cleanup is best-effort.
    }
    setIncomingTrack(null);
  }, []);

  const resetActiveCrossfade = useCallback(() => {
    if (
      crossfadeIntervalRef.current !== null ||
      crossfadeIncomingRef.current ||
      crossfadeTriggeredRef.current
    ) {
      cancelPendingCrossfade();
      try {
        audioRef.current?.setVolume(
          effectiveTrackVolume(
            playerVolumeRef.current,
            currentTrackRef.current,
            replayGainEnabledRef.current,
          ),
        );
      } catch {
        // Active-slot volume restoration is best-effort.
      }
    }
  }, [cancelPendingCrossfade]);

  const ensureNotificationPermission = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    try {
      const existingPermission = await AudioManager.checkNotificationPermissions();
      if (existingPermission === 'Granted') {
        notificationPermissionRequested.current = false;
        return;
      }
      if (notificationPermissionRequested.current) return;
      notificationPermissionRequested.current = true;
      const permission = await AudioManager.requestNotificationPermissions();
      if (permission !== 'Granted') {
        setNotice('Allow notifications to use Android background playback controls.');
      }
    } catch (error) {
      setNotice(`Could not request playback notifications: ${errorMessage(error)}`);
    }
  }, [setNotice]);

  const hideNotification = useCallback(
    ({ reportError = false }: { reportError?: boolean } = {}) => {
      notificationGenerationRef.current += 1;
      notificationActiveRef.current = false;
      notificationControlsStateRef.current = {
        initialized: false,
        hasNext: false,
        hasPrevious: false,
      };
      if (
        Platform.OS === 'web' &&
        typeof navigator !== 'undefined' &&
        'mediaSession' in navigator
      ) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      }
      const nextOperation = notificationQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          await PlaybackNotificationManager.hide();
        })
        .catch((error: unknown) => {
          if (reportError) {
            setNotice(`Could not close playback controls: ${errorMessage(error)}`);
          }
        });
      notificationQueueRef.current = nextOperation;
    },
    [setNotice],
  );

  const updateNotification = useCallback(
    (
      state: 'playing' | 'paused',
      elapsedTime = playbackCurrentTimeRef.current,
      trackOverride?: Track | null,
      durationOverride?: number,
    ) => {
      const targetTrack =
        trackOverride !== undefined ? trackOverride : currentTrackRef.current;
      if (!targetTrack) return;
      const resolvedDuration =
        durationOverride !== undefined
          ? durationOverride
          : playbackDurationRef.current > 0
            ? playbackDurationRef.current
            : targetTrack.duration ?? 0;
      const payload = buildPlaybackNotificationPayload({
        title: targetTrack.title,
        artist: targetTrack.artist,
        album: targetTrack.album,
        artworkUri:
          Platform.OS === 'web' ? undefined : getTrackArtworkUri(targetTrack),
        duration: resolvedDuration,
        elapsedTime,
        speed: playbackSpeedRef.current,
        state,
        skipInterval: 15,
      });
      const { hasNext, hasPrevious } = resolveNotificationNavigationFlags(
        playbackQueueRef.current,
        targetTrack.id,
        isRepeatAllRef.current,
      );

      if (
        Platform.OS === 'web' &&
        typeof navigator !== 'undefined' &&
        'mediaSession' in navigator
      ) {
        const webArt = getTrackArtworkUri(targetTrack);
        if (typeof MediaMetadata !== 'undefined') {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: payload.title,
            artist: payload.artist,
            album: payload.album,
            ...(webArt ? { artwork: [{ src: webArt }] } : {}),
          });
        }
        navigator.mediaSession.playbackState = state;
        try {
          if (
            typeof navigator.mediaSession.setPositionState === 'function' &&
            payload.duration > 0
          ) {
            navigator.mediaSession.setPositionState({
              duration: payload.duration,
              playbackRate: state === 'playing' ? payload.speed : 0,
              position: payload.elapsedTime,
            });
          }
        } catch {
          // Browsers reject position updates before media metadata settles.
        }
        notificationActiveRef.current = true;
        notificationControlsStateRef.current = {
          initialized: true,
          hasNext,
          hasPrevious,
        };
        return;
      }

      const showGeneration = ++notificationGenerationRef.current;
      notificationActiveRef.current = true;
      const nextOperation = notificationQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          if (showGeneration !== notificationGenerationRef.current) return;
          await ensureNotificationPermission();
          if (showGeneration !== notificationGenerationRef.current) return;
          await PlaybackNotificationManager.show(payload);
          if (showGeneration !== notificationGenerationRef.current) return;
          const prevControls = notificationControlsStateRef.current;
          if (!prevControls.initialized) {
            await PlaybackNotificationManager.enableControl('play', true);
            await PlaybackNotificationManager.enableControl('pause', true);
            await PlaybackNotificationManager.enableControl('stop', true);
            await PlaybackNotificationManager.enableControl('seekTo', true);
            await PlaybackNotificationManager.enableControl('skipForward', false);
            await PlaybackNotificationManager.enableControl('skipBackward', false);
            await PlaybackNotificationManager.enableControl('nextTrack', hasNext);
            await PlaybackNotificationManager.enableControl('previousTrack', hasPrevious);
            if (showGeneration === notificationGenerationRef.current) {
              notificationControlsStateRef.current = {
                initialized: true,
                hasNext,
                hasPrevious,
              };
            }
          } else if (
            prevControls.hasNext !== hasNext ||
            prevControls.hasPrevious !== hasPrevious
          ) {
            if (prevControls.hasNext !== hasNext) {
              await PlaybackNotificationManager.enableControl('nextTrack', hasNext);
            }
            if (prevControls.hasPrevious !== hasPrevious) {
              await PlaybackNotificationManager.enableControl('previousTrack', hasPrevious);
            }
            if (showGeneration === notificationGenerationRef.current) {
              notificationControlsStateRef.current = {
                initialized: true,
                hasNext,
                hasPrevious,
              };
            }
          }
        })
        .catch((error: unknown) => {
          if (showGeneration === notificationGenerationRef.current) {
            notificationActiveRef.current = false;
            notificationControlsStateRef.current = {
              initialized: false,
              hasNext: false,
              hasPrevious: false,
            };
          }
          setNotice(`Could not update playback controls: ${errorMessage(error)}`);
        });
      notificationQueueRef.current = nextOperation;
    },
    [ensureNotificationPermission, setNotice],
  );

  const persistImportedTracks = useCallback(
    (importedTracks: Track[]) =>
      updateLibrary((currentTracks) => {
        const tracksById = new Map(currentTracks.map((track) => [track.id, track]));
        for (const track of importedTracks) tracksById.set(track.id, track);
        return [...tracksById.values()];
      }),
    [updateLibrary],
  );

  const enqueueMetadataEnrichment = useCallback(
    (items: { track: Track; metadataFile: File | Blob }[]) => {
      if (items.length > 0) {
        const queuedIds = new Set(metadataQueueRef.current.map((item) => item.track.id));
        for (const item of items) {
          if (!queuedIds.has(item.track.id)) {
            metadataQueueRef.current.push(item);
            queuedIds.add(item.track.id);
          }
        }
      }
      if (metadataQueueRef.current.length === 0 || metadataWorkerRunningRef.current) return;
      metadataWorkerRunningRef.current = true;
      void (async () => {
        const enrichedBatch: Track[] = [];
        const flushBatch = async () => {
          if (enrichedBatch.length === 0) return;
          const toSave = enrichedBatch.splice(0, enrichedBatch.length);
          const byId = new Map(toSave.map((item) => [item.id, item]));
          try {
            await updateLibrary((currentTracks) =>
              currentTracks.map((current) => {
                const updated = byId.get(current.id);
                return updated ? { ...current, ...updated } : current;
              }),
            );
          } catch (error) {
            console.warn(`Could not save background metadata: ${errorMessage(error)}`);
          }
        };

        try {
          while (metadataQueueRef.current.length > 0) {
            const batch = metadataQueueRef.current.splice(0, METADATA_ENRICH_BATCH_SIZE);
            await Promise.all(
              batch.map(async ({ track, metadataFile }) => {
                const latestTrack = tracksRef.current.find((t) => t.id === track.id) ?? track;
                try {
                  const metadata = await readTrackMetadata(
                    metadataFile,
                    latestTrack,
                    latestTrack.id,
                    makeWebObjectUrl,
                  );
                  if (
                    Platform.OS === 'web' &&
                    metadata.artworkUri &&
                    latestTrack.artworkUri?.startsWith('blob:') &&
                    latestTrack.artworkUri !== metadata.artworkUri
                  ) {
                    revokeWebObjectUrl(latestTrack.artworkUri);
                  }
                  const overrides = latestTrack.metadataOverrides;
                  enrichedBatch.push({
                    ...latestTrack,
                    ...metadata,
                    lyrics: metadata.lyrics ?? latestTrack.lyrics,
                    ...(overrides
                      ? {
                          title: overrides.title?.trim() || metadata.title,
                          artist: overrides.artist?.trim() || metadata.artist,
                          album: overrides.album ?? metadata.album,
                          albumArtist: overrides.albumArtist ?? metadata.albumArtist,
                          composer: overrides.composer ?? metadata.composer,
                          genre: overrides.genre ?? metadata.genre,
                          year: overrides.year ?? latestTrack.year,
                          bpm: overrides.bpm ?? latestTrack.bpm,
                          trackNumber: overrides.trackNumber ?? latestTrack.trackNumber,
                          discNumber: overrides.discNumber ?? latestTrack.discNumber,
                          comments: overrides.comments ?? latestTrack.comments,
                        }
                      : {}),
                    artworkUri: metadata.artworkUri ?? latestTrack.artworkUri,
                  });
                } catch {
                  enrichedBatch.push({
                    ...latestTrack,
                    metadata: latestTrack.metadata ?? fallbackTrackMetadata(metadataFile, latestTrack).metadata,
                    metadataVersion: TRACK_METADATA_VERSION,
                    metadataLoaded: true,
                  });
                }
              }),
            );
            if (enrichedBatch.length >= MUSIC_SCAN_BATCH_SIZE) {
              await flushBatch();
            }
            await yieldToUi();
          }
          await flushBatch();
        } finally {
          metadataWorkerRunningRef.current = false;
          if (metadataQueueRef.current.length > 0) {
            enqueueMetadataEnrichment([]);
          }
        }
      })();
    },
    [makeWebObjectUrl, updateLibrary],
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
          if (active) {
            ignoredDropSourcesRef.current = parsed;
            setIgnoredDropSources(parsed);
          }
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
            if (typeof settings.replayGainEnabled === 'boolean') {
              replayGainEnabledRef.current = settings.replayGainEnabled;
              setReplayGainEnabled(settings.replayGainEnabled);
            }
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
          const wasPlaying =
            Boolean(currentTrackRef.current) &&
            (playbackPlayingRef.current || restorePlayOnLoadRef.current);
          interruptedPlaybackRef.current = wasPlaying;
          if (wasPlaying) {
            notificationActions.current.pause();
            setNotice('Playback paused for an audio interruption.');
          }
        } else if (
          event.type === 'ended' &&
          event.shouldResume &&
          interruptedPlaybackRef.current
        ) {
          interruptedPlaybackRef.current = false;
          if (currentTrackRef.current) {
            notificationActions.current.play();
          }
        }
      },
    );
    return () => {
      routeSubscription.remove();
      interruptionSubscription.remove();
      AudioManager.observeAudioInterruptions(false);
    };
  }, []);

  useEffect(() => {
    void AsyncStorage.setItem(
      PLAYBACK_SETTINGS_KEY,
      JSON.stringify({ gaplessPlayback, crossfadeSeconds, replayGainEnabled }),
    ).catch((error: unknown) => {
      setNotice(`Could not save playback preferences: ${errorMessage(error)}`);
    });
  }, [crossfadeSeconds, gaplessPlayback, replayGainEnabled]);

  useEffect(() => {
    replayGainEnabledRef.current = replayGainEnabled;
    if (Platform.OS === 'web') {
      try {
        audioRef.current?.setVolume(
          effectiveTrackVolume(playerVolume, currentTrack, replayGainEnabled),
        );
      } catch {
        // Web volume sync is best-effort.
      }
      return;
    }
    if (equalizerPreampGainRef.current) {
      equalizerPreampGainRef.current.gain.value = replayGainEnabled
        ? replayGainToLinear(currentTrack?.replayGainDb)
        : 1;
    }
  }, [currentTrack, playerVolume, replayGainEnabled]);

  useEffect(() => {
    stopAfterCurrentTrackRef.current = stopAfterCurrentTrack;
  }, [stopAfterCurrentTrack]);

  useEffect(() => {
    abLoopRef.current = abLoop;
  }, [abLoop]);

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
        const normalized = reviewHelpers.normalizeRepeatMode(
          saved === 'true' ? 'one' : saved === 'false' ? 'off' : saved,
        );
        setIsRepeating(normalized === 'one');
        setIsRepeatAll(normalized === 'all');
        void AsyncStorage.setItem(REPEAT_MODE_KEY, normalized).catch(
          (error: unknown) => setNotice(`Could not normalize repeat preference: ${errorMessage(error)}`),
        );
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
      flushPendingListeningSeconds();
      cancelPendingCrossfade();
      try {
        const inactiveSlot = activeAudioSlotRef.current === 'a'
          ? audioRefB.current
          : audioRefA.current;
        inactiveSlot?.pause();
        inactiveSlot?.setVolume(0);
        audioRef.current?.pause();
      } catch {
        // Sleep timer transport cleanup is best-effort.
      }
      playbackPlayingRef.current = false;
      setPlayback((status) => ({ ...status, playing: false }));
      setIptvSleepPauseVersion((version) => version + 1);
      setSleepTimerEndsAt(null);
      setSleepTimerMinutes(0);
      setSleepTimerRemainingMinutes(0);
      void AsyncStorage.removeItem(SLEEP_TIMER_KEY).catch(() => undefined);
      hideNotification({ reportError: true });
      setNotice('Sleep timer stopped playback.');
    }, Math.max(0, sleepTimerEndsAt - Date.now()));
    return () => {
      clearInterval(remainingTimer);
      clearTimeout(timeout);
    };
  }, [cancelPendingCrossfade, flushPendingListeningSeconds, hideNotification, sleepTimerEndsAt]);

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
    if (advancedFilter === 'favorites') playableTracks = playableTracks.filter((track) => track.favorite === true);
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
          if (sortMode === 'dateAdded') {
            const comparison = first.group.newestAddedAt - second.group.newestAddedAt;
            return (
              (comparison * (sortDirection === 'ascending' ? 1 : -1)) ||
              compareMetadataValues(first.group.title, second.group.title)
            );
          }
          return (
            compareSortValues(first.sortValue, second.sortValue, sortMode, sortDirection) ||
            compareMetadataValues(first.group.title, second.group.title) *
              (sortDirection === 'ascending' ? 1 : -1)
          );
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
        if (sortMode === 'dateAdded') {
          const comparison = first.track.addedAt - second.track.addedAt;
          return (
            (comparison * (sortDirection === 'ascending' ? 1 : -1)) ||
            compareMetadataValues(first.track.title, second.track.title)
          );
        }
        return (
          compareSortValues(first.sortValue, second.sortValue, sortMode, sortDirection) ||
          compareMetadataValues(first.track.title, second.track.title) *
            (sortDirection === 'ascending' ? 1 : -1)
        );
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
        const [saved, savedSchema] = await Promise.all([
          AsyncStorage.getItem(LIBRARY_KEY),
          AsyncStorage.getItem(MUSIC_LIBRARY_SCHEMA_KEY),
        ]);
        const parsed: unknown = saved ? JSON.parse(saved) : [];
        if (!Array.isArray(parsed)) {
          throw new Error('Your saved music library could not be read.');
        }

        const validTracks = parsed.filter(isTrack);
        const droppedTracksCount = parsed.length - validTracks.length;
        const availableTracks: { track: Track; audio: File | Blob }[] = [];
        for (let index = 0; index < validTracks.length; index += 1) {
          const track = validTracks[index];
          if (index > 0 && index % 16 === 0) await yieldToUi();
          if (Platform.OS === 'web') {
            if (!isWebTrackUri(track.uri)) continue;
            const audio = await loadWebAudio(track.id);
            if (audio) availableTracks.push({ track, audio });
            continue;
          }
          try {
            const file = new File(track.uri);
            if (file.exists) availableTracks.push({ track, audio: file });
          } catch {
            // Skip inaccessible paths cleanly on startup.
          }
        }
        const pendingMetadataItems: { track: Track; metadataFile: File | Blob }[] = [];
        const migratedTracks: Track[] = [];
        for (let index = 0; index < availableTracks.length; index += 1) {
          const { track, audio } = availableTracks[index];
          if (index > 0 && index % 16 === 0) await yieldToUi();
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
          if (Platform.OS !== 'web' && customArtworkUri) {
            try {
              if (!new File(customArtworkUri).exists) {
                customArtworkUri = undefined;
              }
            } catch {
              customArtworkUri = undefined;
            }
          }
          const playableTrack: Track = {
            ...track,
            unavailable: false,
            uri: Platform.OS === 'web' ? makeWebObjectUrl(audio as Blob) : track.uri,
            artworkUri,
            customArtworkUri,
            lyrics: track.lyrics ?? track.metadata?.Lyrics,
          };
          migratedTracks.push(playableTrack);
          if (
            !track.metadataLoaded ||
            track.metadataVersion !== TRACK_METADATA_VERSION
          ) {
            pendingMetadataItems.push({ track: playableTrack, metadataFile: audio });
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
          tracksRef.current = retainedTracks;
          trackSourceIndexRef.current = buildTrackSourceIndex(retainedTracks);
          setTracks(retainedTracks);
          const retainedIds = new Set(retainedTracks.map((track) => track.id));
          const reconciledQueue = playbackQueueRef.current.filter((track) =>
            retainedIds.has(track.id) && track.unavailable !== true,
          );
          playbackQueueRef.current = reconciledQueue;
          setPlaybackQueue(reconciledQueue);
          const savedTracksById = new Map(
            validTracks.map((track) => [track.id, track]),
          );
          const libraryChanged =
            retainedTracks.some((track) => {
              const savedTrack = savedTracksById.get(track.id);
              return (
                !savedTrack ||
                track.uri !== savedTrack.uri ||
                track.customArtworkUri !== savedTrack.customArtworkUri ||
                (track.unavailable === true) !== (savedTrack.unavailable === true) ||
                track.unavailableReason !== savedTrack.unavailableReason
              );
            }) || droppedTracksCount > 0;
          const schemaNeedsMigration =
            Number(savedSchema ?? '') !== MUSIC_LIBRARY_SCHEMA_VERSION;
          if (libraryChanged || schemaNeedsMigration) {
            await withMusicStorageLock(async () => {
              if (libraryChanged) await saveLibrary(retainedTracks);
              if (schemaNeedsMigration) {
                await AsyncStorage.setItem(
                  MUSIC_LIBRARY_SCHEMA_KEY,
                  String(MUSIC_LIBRARY_SCHEMA_VERSION),
                );
              }
            });
          }
          if (droppedTracksCount > 0) {
            setNotice(
              `${droppedTracksCount} corrupted or unsupported saved ${
                droppedTracksCount === 1 ? 'song record was' : 'song records were'
              } skipped during library migration.`,
            );
          } else if (unavailableTrackCount > 0) {
            setNotice(
              `${unavailableTrackCount} saved ${
                unavailableTrackCount === 1 ? 'song is' : 'songs are'
              } currently inaccessible. They remain in your library; scan their folder again to restore access.`,
            );
          }
          if (pendingMetadataItems.length > 0) {
            enqueueMetadataEnrichment(pendingMetadataItems);
          }
        } else if (Platform.OS === 'web') {
          retainedTracks.forEach((track) => {
            if (migratedTracksById.has(track.id)) {
              revokeWebObjectUrl(track.uri);
              if (track.artworkUri?.startsWith('blob:')) revokeWebObjectUrl(track.artworkUri);
              if (track.customArtworkUri?.startsWith('blob:')) {
                revokeWebObjectUrl(track.customArtworkUri);
              }
            }
          });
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
  }, [enqueueMetadataEnrichment, makeWebObjectUrl, saveLibrary]);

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
        persistPlaybackSession();
        listeningTrackRef.current = null;
        lastListeningWallTimeRef.current = 0;
        return;
      }
      if (state !== 'active') return;
      if (!isPickingSystemMediaRef.current) {
        requestDropFolderScan();
      }
      void withMusicStorageLock(async () => {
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
        const currentTracks = tracksRef.current;
        let tracksChanged = false;
        const nextTracks = currentTracks.map((track) => {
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
          tracksChanged = true;
          const refreshedTrack: Track = {
            ...track,
            aiTags: savedTrack.aiTags ?? [],
            aiAnalyzedAt: savedTrack.aiAnalyzedAt,
            aiAnalysisVersion: savedTrack.aiAnalysisVersion,
          };
          if (savedTrack.aiError) refreshedTrack.aiError = savedTrack.aiError;
          else delete refreshedTrack.aiError;
          return refreshedTrack;
        });
        if (tracksChanged) {
          tracksRef.current = nextTracks;
          trackSourceIndexRef.current = buildTrackSourceIndex(nextTracks);
          setTracks(nextTracks);
          syncActiveTrackSnapshotsRef.current(nextTracks);
        }
        const updatedPlaylists = [
          ...playlistsRef.current.filter((playlist) => !playlist.generatedByAi),
          ...parsedPlaylists.filter((playlist) => playlist.generatedByAi),
        ];
        await savePlaylists(updatedPlaylists);
        playlistsRef.current = updatedPlaylists;
        setPlaylists(updatedPlaylists);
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
  }, [flushPendingListeningSeconds, persistPlaybackSession, requestDropFolderScan, savePlaylists]);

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
    let active = true;
    void AsyncStorage.getItem(CUSTOM_EQ_PRESETS_KEY)
      .then((saved) => {
        if (!active || !saved) return;
        const parsed: unknown = JSON.parse(saved);
        if (!Array.isArray(parsed)) return;
        const validPresets = parsed.filter((item): item is CustomEqualizerPreset => {
          if (typeof item !== 'object' || item === null) return false;
          const candidate = item as Partial<CustomEqualizerPreset>;
          return (
            typeof candidate.id === 'string' &&
            typeof candidate.name === 'string' &&
            Array.isArray(candidate.bands) &&
            candidate.bands.length === EQUALIZER_BANDS.length &&
            candidate.bands.every(
              (band) => typeof band === 'number' && Number.isFinite(band) && band >= -12 && band <= 12,
            ) &&
            (candidate.routeName === undefined || typeof candidate.routeName === 'string')
          );
        });
        setCustomEqPresets(validPresets);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setCustomEqPresetsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!customEqPresetsLoaded) return;
    void AsyncStorage.setItem(CUSTOM_EQ_PRESETS_KEY, JSON.stringify(customEqPresets)).catch(
      () => undefined,
    );
  }, [customEqPresets, customEqPresetsLoaded]);

  useEffect(() => {
    if (!equalizerLoaded) return;
    const normalizedRoute = audioRouteName.trim().toLocaleLowerCase();
    if (!normalizedRoute || normalizedRoute === 'system default') {
      lastAppliedRouteRef.current = normalizedRoute;
      return;
    }
    if (lastAppliedRouteRef.current === normalizedRoute) return;
    lastAppliedRouteRef.current = normalizedRoute;
    const matched = customEqPresets.find((preset) => {
      const key = preset.routeName?.trim().toLocaleLowerCase();
      return Boolean(key && (normalizedRoute === key || normalizedRoute.includes(key) || key.includes(normalizedRoute)));
    });
    if (matched) {
      changeEqualizerSettings({ enabled: true, bands: [...matched.bands] });
      setNotice(`Applied equalizer preset “${matched.name}” for ${audioRouteName}.`);
    }
  }, [audioRouteName, changeEqualizerSettings, customEqPresets, equalizerLoaded]);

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
      equalizerSourceA.current?.disconnect();
      equalizerSourceB.current?.disconnect();
      equalizerPreampGainRef.current?.disconnect();
      equalizerFilters.current.forEach((filter) => filter.disconnect());
      if (audioContext) {
        void audioContext.close().catch((error: unknown) => {
          console.warn(`Could not close the audio context: ${errorMessage(error)}`);
        });
      }
    },
    [audioContext],
  );

  useEffect(() => {
    try {
      audioRef.current?.setPlaybackRate(playbackSpeed);
    } catch {
      // Playback speed is best-effort if the platform handle rejects it.
    }
    if (notificationActiveRef.current && currentTrackRef.current) {
      updateNotification(
        playbackPlayingRef.current ? 'playing' : 'paused',
        playbackCurrentTimeRef.current,
        currentTrackRef.current,
      );
    }
  }, [playbackSpeed, currentTrack?.id, updateNotification]);

  useEffect(() => {
    if (!notificationActiveRef.current || !currentTrackRef.current) return;
    const { hasNext, hasPrevious } = resolveNotificationNavigationFlags(
      playbackQueue,
      currentTrackRef.current.id,
      isRepeatAll,
    );
    const prevControls = notificationControlsStateRef.current;
    if (
      !prevControls.initialized ||
      prevControls.hasNext !== hasNext ||
      prevControls.hasPrevious !== hasPrevious
    ) {
      updateNotification(
        playbackPlayingRef.current ? 'playing' : 'paused',
        playbackCurrentTimeRef.current,
        currentTrackRef.current,
      );
    }
  }, [playbackQueue, isRepeatAll, updateNotification]);

  const setPlaybackQueueSynced = useCallback((queue: Track[]) => {
    const availableQueue = reviewHelpers.filterAvailableTracks(queue) as Track[];
    playbackQueueRef.current = availableQueue;
    setPlaybackQueue(availableQueue);
  }, []);

  const syncActiveTrackSnapshots = useCallback((updatedTracks: Track[]) => {
    const byId = new Map(updatedTracks.map((track) => [track.id, track]));
    let queueChanged = false;
    const nextQueue = playbackQueueRef.current.map((queuedTrack) => {
      const updated = byId.get(queuedTrack.id);
      if (!updated || updated === queuedTrack) return queuedTrack;
      queueChanged = true;
      return updated;
    });
    if (queueChanged) {
      playbackQueueRef.current = nextQueue;
      setPlaybackQueue(nextQueue);
    }
    const activeTrack = currentTrackRef.current;
    if (activeTrack) {
      const updatedActive = byId.get(activeTrack.id);
      if (updatedActive && updatedActive !== activeTrack) {
        currentTrackRef.current = updatedActive;
        setCurrentTrack(updatedActive);
        if (notificationActiveRef.current) {
          updateNotification(
            playbackPlayingRef.current ? 'playing' : 'paused',
            playbackCurrentTimeRef.current,
            updatedActive,
          );
        }
      }
    }
    const incoming = incomingTrackRef.current;
    if (incoming) {
      const updatedIncoming = byId.get(incoming.id);
      if (updatedIncoming && updatedIncoming !== incoming) {
        incomingTrackRef.current = updatedIncoming;
        setIncomingTrack(updatedIncoming);
      }
    }
  }, [updateNotification]);
  const syncActiveTrackSnapshotsRef = useRef(syncActiveTrackSnapshots);
  syncActiveTrackSnapshotsRef.current = syncActiveTrackSnapshots;

  useEffect(() => {
    if (isLoading) return;
    let active = true;
    let restoreTimeout: ReturnType<typeof setTimeout> | null = null;
    void AsyncStorage.getItem(PLAYBACK_SESSION_KEY)
      .then((saved) => {
        if (!saved || !active) return;
        const parsed: unknown = JSON.parse(saved);
        const resolvedSession = resolveSessionRestore(
          parsed,
          tracksRef.current,
          PLAYBACK_SESSION_VERSION,
        );
        if (!resolvedSession) return;
        if (resolvedSession.queue.length > 0) {
          setPlaybackQueueSynced(resolvedSession.queue);
        }
        if (resolvedSession.currentTrack) {
          const savedTrack = resolvedSession.currentTrack;
          const boundedPosition = resolvedSession.position;
          activeAudioSlotRef.current = 'a';
          currentTrackIdRef.current = savedTrack.id;
          currentTrackRef.current = savedTrack;
          restoredPositionRef.current = boundedPosition;
          restorePlayOnLoadRef.current = false;
          playbackCurrentTimeRef.current = boundedPosition;
          playbackDurationRef.current = savedTrack.duration ?? 0;
          playbackPlayingRef.current = false;
          lastRecordedPlayTrackRef.current = null;
          listeningTrackRef.current = null;
          lastListeningPositionRef.current = 0;
          lastListeningWallTimeRef.current = 0;
          crossfadeTriggeredRef.current = false;
          crossfadeIncomingRef.current = false;
          setActiveAudioSlot('a');
          setCurrentTrack(savedTrack);
          setPlayback((status) => ({
            ...status,
            currentTime: boundedPosition,
            duration: savedTrack.duration ?? status.duration,
            playing: false,
          }));
          if (restoreTimeout) clearTimeout(restoreTimeout);
          restoreTimeout = setTimeout(() => {
            restoredPositionRef.current = null;
            restorePlayOnLoadRef.current = false;
          }, 15_000);
        }
        setIsShuffling(resolvedSession.shuffle);
        setIsRepeating(resolvedSession.repeat);
        setIsRepeatAll(resolvedSession.repeatAll);
      })
      .catch((error: unknown) => {
        if (active) setNotice(`Could not restore playback session: ${errorMessage(error)}`);
      });
    return () => {
      active = false;
      if (restoreTimeout) clearTimeout(restoreTimeout);
    };
  }, [isLoading, setPlaybackQueueSynced]);

  const clearSeekHold = useCallback(() => {
    seekHoldActiveRef.current = false;
    if (seekHoldIntervalRef.current !== null) {
      clearInterval(seekHoldIntervalRef.current);
      seekHoldIntervalRef.current = null;
    }
  }, []);

  const clearCurrentPlayback = useCallback((hideNotificationControls = true) => {
    clearSeekHold();
    cancelPendingCrossfade();
    interruptedPlaybackRef.current = false;
    try {
      audioRefA.current?.pause();
      audioRefB.current?.pause();
      audioRefA.current?.setVolume(0);
      audioRefB.current?.setVolume(0);
    } catch {
      // Transport cleanup is best-effort.
    }
    try {
      equalizerSourceA.current?.disconnect();
    } catch {
      // Node may already be detached when AudioHost unmounts.
    }
    try {
      equalizerSourceB.current?.disconnect();
    } catch {
      // Node may already be detached when AudioHost unmounts.
    }
    equalizerSourceA.current = null;
    equalizerSourceB.current = null;
    equalizerElementA.current = null;
    equalizerElementB.current = null;
    restoredPositionRef.current = null;
    restorePlayOnLoadRef.current = false;
    currentTrackIdRef.current = null;
    currentTrackRef.current = null;
    listeningTrackRef.current = null;
    lastListeningPositionRef.current = 0;
    lastListeningWallTimeRef.current = 0;
    playbackCurrentTimeRef.current = 0;
    playbackDurationRef.current = 0;
    playbackPlayingRef.current = false;
    abLoopRef.current = { a: null, b: null };
    setAbLoop({ a: null, b: null });
    stopAfterCurrentTrackRef.current = false;
    setStopAfterCurrentTrack(false);
    setCurrentTrack(null);
    setPlayback({ currentTime: 0, duration: 0, playing: false });
    if (hideNotificationControls) {
      hideNotification({ reportError: true });
    }
  }, [cancelPendingCrossfade, clearSeekHold, hideNotification]);

  const playTrack = (
    track: Track,
    queue?: Track[],
    { preserveRestore = false }: { preserveRestore?: boolean } = {},
  ) => {
    if (track.unavailable === true) {
      setNotice('This track is unavailable. Restore source access or rescan the folder.');
      return;
    }
    flushPendingListeningSeconds();
    cancelPendingCrossfade();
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
    if (currentTrackRef.current?.id === track.id) {
      const currentSlot = activeAudioSlotRef.current;
      const activeHandle = currentSlot === 'a' ? audioRefA.current : audioRefB.current;
      const inactiveHandle = currentSlot === 'a' ? audioRefB.current : audioRefA.current;
      audioRef.current = activeHandle;
      restoredPositionRef.current = null;
      restorePlayOnLoadRef.current = false;
      try {
        inactiveHandle?.pause();
        inactiveHandle?.setVolume(0);
        if (Platform.OS !== 'web' && audioContext?.state === 'suspended') {
          void audioContext.resume().catch(() => undefined);
        }
        activeHandle?.setPlaybackRate(playbackSpeedRef.current);
        activeHandle?.setVolume(
          effectiveTrackVolume(playerVolume, track, replayGainEnabledRef.current),
        );
        activeHandle?.seekToTime(0);
        activeHandle?.play();
        playbackCurrentTimeRef.current = 0;
        playbackPlayingRef.current = true;
        updateNotification('playing', 0, track);
      } catch (error) {
        setNotice(`Could not restart this song: ${errorMessage(error)}`);
      }
      return;
    }
    if (!preserveRestore) {
      restoredPositionRef.current = null;
      restorePlayOnLoadRef.current = false;
    }
    activeAudioSlotRef.current = 'a';
    setActiveAudioSlot('a');
    try {
      audioRefB.current?.pause();
      audioRefB.current?.setVolume(0);
      audioRefA.current?.setVolume(
        effectiveTrackVolume(playerVolume, track, replayGainEnabledRef.current),
      );
    } catch {
      // Slot cleanup is best-effort.
    }
    audioRef.current = audioRefA.current;
    currentTrackIdRef.current = track.id;
    currentTrackRef.current = track;
    lastNotifiedDurationRef.current = 0;
    lastRecordedPlayTrackRef.current = null;
    listeningTrackRef.current = null;
    lastListeningPositionRef.current = 0;
    lastListeningWallTimeRef.current = 0;
    playbackCurrentTimeRef.current = 0;
    playbackDurationRef.current = 0;
    playbackPlayingRef.current = false;
    abLoopRef.current = { a: null, b: null };
    setAbLoop({ a: null, b: null });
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
    resetActiveCrossfade();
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
    const availableInputs = tracksToAdd.filter((track) => track.unavailable !== true);
    if (availableInputs.length === 0) {
      setNotice(
        tracksToAdd.length === 1
          ? `${label} is unavailable.`
          : 'Selected songs are unavailable.',
      );
      return;
    }
    const queue = playbackQueueRef.current;
    const queuedIds = new Set(queue.map((track) => track.id));
    const additions = availableInputs.filter((track) => {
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

  const playTrackNext = (track: Track) => {
    if (track.unavailable === true) {
      setNotice('This track is unavailable.');
      return;
    }
    const nextQueue = insertTrackNextInQueue(
      playbackQueueRef.current,
      currentTrackRef.current?.id ?? null,
      track,
    );
    if (!currentTrackRef.current) {
      playTrack(track, nextQueue);
      return;
    }
    resetActiveCrossfade();
    setPlaybackQueueSynced(nextQueue);
    setNotice(`Playing “${track.title}” next.`);
  };

  const toggleTrackFavorite = (track: Track) => {
    const nextFavorite = track.favorite !== true;
    void updateLibrary((currentTracks) =>
      currentTracks.map((item) =>
        item.id === track.id ? { ...item, favorite: nextFavorite } : item,
      ),
    )
      .then((updatedTracks) => {
        syncActiveTrackSnapshots(updatedTracks);
        setNotice(nextFavorite ? `Added “${track.title}” to favorites.` : `Removed “${track.title}” from favorites.`);
      })
      .catch((error: unknown) => {
        setNotice(`Could not update favorite: ${errorMessage(error)}`);
      });
  };

  const addTrackBookmark = (
    track: Track,
    positionSeconds: number,
    customLabel?: string,
  ) => {
    const clampedPos = Math.max(0, Math.round(positionSeconds * 10) / 10);
    const label = customLabel?.trim() || formatTime(clampedPos);
    const nextBookmark: TrackBookmark = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      position: clampedPos,
      label,
      createdAt: Date.now(),
    };
    void updateLibrary((currentTracks) =>
      currentTracks.map((item) => {
        if (item.id !== track.id) return item;
        const nextBookmarks = [...(item.bookmarks ?? []), nextBookmark].sort(
          (first, second) => first.position - second.position,
        );
        return { ...item, bookmarks: nextBookmarks };
      }),
    )
      .then((updatedTracks) => {
        syncActiveTrackSnapshots(updatedTracks);
        setNotice(`Bookmarked “${track.title}” at ${formatTime(clampedPos)}.`);
      })
      .catch((error: unknown) => {
        setNotice(`Could not save bookmark: ${errorMessage(error)}`);
      });
  };

  const deleteTrackBookmark = (track: Track, bookmarkId: string) => {
    void updateLibrary((currentTracks) =>
      currentTracks.map((item) => {
        if (item.id !== track.id) return item;
        const filtered = (item.bookmarks ?? []).filter((bm) => bm.id !== bookmarkId);
        return { ...item, bookmarks: filtered };
      }),
    )
      .then((updatedTracks) => {
        syncActiveTrackSnapshots(updatedTracks);
      })
      .catch((error: unknown) => {
        setNotice(`Could not remove bookmark: ${errorMessage(error)}`);
      });
  };

  const saveQueueAsPlaylist = async () => {
    const queueIds = playbackQueueRef.current.map((track) => track.id);
    if (queueIds.length === 0) return;
    const baseName = `Queue ${new Date().toLocaleDateString()}`;
    let candidateName = baseName;
    let suffix = 2;
    while (
      playlistsRef.current.some(
        (playlist) =>
          playlist.name.toLocaleLowerCase() === candidateName.toLocaleLowerCase(),
      )
    ) {
      candidateName = `${baseName} (${suffix})`;
      suffix += 1;
    }
    const now = Date.now();
    const newPlaylist: Playlist = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      name: candidateName,
      trackIds: queueIds,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await updatePlaylists((current) => [...current, newPlaylist]);
      setNotice(`Saved queue as playlist “${candidateName}”.`);
    } catch (error) {
      setNotice(`Could not save queue as playlist: ${errorMessage(error)}`);
    }
  };

  const saveCustomEqPreset = (name: string, routeName?: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const nextPreset: CustomEqualizerPreset = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      bands: [...equalizerSettings.bands],
      ...(routeName ? { routeName } : {}),
    };
    setCustomEqPresets((current) => [...current, nextPreset]);
    setNotice(`Equalizer preset “${trimmed}” saved.`);
  };

  const deleteCustomEqPreset = (id: string) => {
    setCustomEqPresets((current) => current.filter((preset) => preset.id !== id));
    setNotice('Custom equalizer preset deleted.');
  };

  const renameCustomEqPreset = (id: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    setCustomEqPresets((current) =>
      current.map((preset) =>
        preset.id === id ? { ...preset, name: trimmed } : preset,
      ),
    );
    setNotice(`Equalizer preset renamed to “${trimmed}”.`);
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
    resetActiveCrossfade();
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
  }, [queueRowOffsets, reduceMotion, resetActiveCrossfade]);

  const removeQueueTrack = (track: Track, index: number) => {
    const updatedQueue = playbackQueueRef.current.filter((item) => item.id !== track.id);
    playbackQueueRef.current = updatedQueue;
    setPlaybackQueue(updatedQueue);
    cancelPendingCrossfade();
    try {
      const inactiveSlot = activeAudioSlotRef.current === 'a'
        ? audioRefB.current
        : audioRefA.current;
      inactiveSlot?.pause();
      inactiveSlot?.setVolume(0);
      audioRef.current?.setVolume(
        effectiveTrackVolume(
          playerVolume,
          currentTrackRef.current,
          replayGainEnabledRef.current,
        ),
      );
    } catch {
      // Queue cleanup is best-effort.
    }
    if (currentTrackRef.current?.id !== track.id) return;

    if (updatedQueue.length > 0) {
      playTrack(updatedQueue[Math.min(index, updatedQueue.length - 1)]);
      return;
    }

    clearCurrentPlayback(true);
  };

  const changeVolume = (value: number) => {
    volumeChangeVersion.current += 1;
    setPlayerVolume(value);
    if (Platform.OS === 'web') {
      try {
        audioRef.current?.setVolume(
          effectiveTrackVolume(
            value,
            currentTrackRef.current,
            replayGainEnabledRef.current,
          ),
        );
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

  const moveTrack = (direction: 1 | -1, recordSkip = true) => {
    const queue = playbackQueueRef.current;
    if (queue.length === 0) return;
    const activeTrack = currentTrackRef.current;
    const nextIndex = nextAvailableQueueIndex(
      queue,
      activeTrack?.id,
      direction,
      isRepeatAll,
    );
    if (nextIndex < 0) return;
    if (recordSkip && activeTrack && !isRepeating) {
      const now = epochTime();
      void updateLibrary((currentTracks) =>
        currentTracks.map((track) =>
          track.id === activeTrack.id
            ? { ...track, skippedCount: (track.skippedCount ?? 0) + 1, lastPlayedAt: now }
            : track,
        ),
      ).catch((error: unknown) => {
        setNotice(`Could not save skip statistics: ${errorMessage(error)}`);
      });
    }
    playTrack(queue[nextIndex]);
  };
  const resumeActivePlayback = useCallback((activeTrack: Track | null) => {
    if (!activeTrack) return;
    if (restoredPositionRef.current !== null) {
      restorePlayOnLoadRef.current = true;
    }
    if (Platform.OS !== 'web' && audioContext?.state === 'suspended') {
      void audioContext.resume().catch((error: unknown) => {
        setNotice(`Could not start audio playback: ${errorMessage(error)}`);
      });
    }
    try {
      audioRef.current?.setPlaybackRate(playbackSpeedRef.current);
      if (crossfadeIntervalRef.current === null) {
        audioRef.current?.setVolume(
          effectiveTrackVolume(
            playerVolumeRef.current,
            activeTrack,
            replayGainEnabledRef.current,
          ),
        );
      }
      audioRef.current?.play();
      playbackPlayingRef.current = true;
      updateNotification('playing', playbackCurrentTimeRef.current, activeTrack);
    } catch (error) {
      setNotice(`Could not start audio playback: ${errorMessage(error)}`);
    }
  }, [audioContext, setNotice, updateNotification]);

  const pauseActivePlayback = useCallback(() => {
    if (
      crossfadeIntervalRef.current !== null ||
      crossfadeIncomingRef.current ||
      crossfadeTriggeredRef.current
    ) {
      cancelPendingCrossfade();
    } else {
      try {
        const inactiveSlot = activeAudioSlotRef.current === 'a'
          ? audioRefB.current
          : audioRefA.current;
        inactiveSlot?.pause();
        inactiveSlot?.setVolume(0);
      } catch {
        // Inactive slot cleanup is best-effort.
      }
    }
    restorePlayOnLoadRef.current = false;
    playbackPlayingRef.current = false;
    try {
      audioRef.current?.pause();
    } catch {
      // Pausing active playback is best-effort if the handle rejects it.
    }
    setPlayback((status) => (status.playing ? { ...status, playing: false } : status));
    updateNotification('paused', playbackCurrentTimeRef.current);
  }, [cancelPendingCrossfade, updateNotification]);

  const stopPlayback = useCallback(() => {
    flushPendingListeningSeconds();
    clearCurrentPlayback(true);
    setIsPlayerOpen(false);
    persistPlaybackSession();
    setNotice('Playback stopped.');
  }, [clearCurrentPlayback, flushPendingListeningSeconds, persistPlaybackSession]);

  const togglePlayback = () => {
    const activeTrack = currentTrackRef.current;
    if (!activeTrack) {
      const rawQueue =
        isShuffling && playbackQueueRef.current.length > 0
          ? playbackQueueRef.current
          : sortedTracks.length > 0
            ? sortedTracks
            : tracksRef.current;
      const queue = reviewHelpers.filterAvailableTracks(rawQueue) as Track[];
      if (queue[0]) playTrack(queue[0], queue);
      return;
    }
    if (playback.playing || restorePlayOnLoadRef.current) {
      pauseActivePlayback();
    } else {
      resumeActivePlayback(activeTrack);
    }
  };

  const seekTo = (position: number) => {
    try {
      const duration = playbackDurationRef.current;
      const clampedPosition = Number.isFinite(position)
        ? Math.max(0, duration > 0 ? Math.min(position, duration) : position)
        : 0;
      flushPendingListeningSeconds();
      if (
        crossfadeIntervalRef.current !== null ||
        crossfadeIncomingRef.current ||
        crossfadeTriggeredRef.current
      ) {
        cancelPendingCrossfade();
        audioRef.current?.setVolume(
          effectiveTrackVolume(
            playerVolumeRef.current,
            currentTrackRef.current,
            replayGainEnabledRef.current,
          ),
        );
      }
      playbackCurrentTimeRef.current = clampedPosition;
      if (restoredPositionRef.current !== null) {
        restoredPositionRef.current = clampedPosition;
      }
      setPlayback((current) => ({ ...current, currentTime: clampedPosition }));
      audioRef.current?.seekToTime(clampedPosition);
      if (notificationActiveRef.current) {
        updateNotification(
          playbackPlayingRef.current ? 'playing' : 'paused',
          clampedPosition,
        );
      }
    } catch (error) {
      setNotice(`Could not change playback position: ${errorMessage(error)}`);
    }
  };

  const stopSeeking = () => {
    clearSeekHold();
  };

  const startSeeking = (direction: 1 | -1) => {
    stopSeeking();
    seekHoldActiveRef.current = true;
    seekHoldPositionRef.current = playbackCurrentTimeRef.current;
    const seekByStep = () => {
      const duration = playbackDurationRef.current;
      if (duration <= 0) return;
      seekHoldPositionRef.current = Math.max(
        0,
        Math.min(seekHoldPositionRef.current + direction * 5, duration),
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

  const onAudioStatus = useCallback((
    trackId: string,
    status: { currentTime: number; duration: number; playing: boolean },
  ) => {
      if (currentTrackIdRef.current !== trackId) return;
      if (shouldDeferZeroStatusDuringRestore(restoredPositionRef.current, status)) {
        if (
          status.duration > 0 &&
          playbackDurationRef.current !== status.duration
        ) {
          playbackDurationRef.current = status.duration;
          setPlayback((current) => ({ ...current, duration: status.duration }));
        }
        return;
      }
      if (
        playbackCurrentTimeRef.current !== status.currentTime ||
        playbackDurationRef.current !== status.duration ||
        playbackPlayingRef.current !== status.playing
      ) {
        playbackCurrentTimeRef.current = status.currentTime;
        playbackDurationRef.current = status.duration;
        playbackPlayingRef.current = status.playing;
        setPlayback(status);
      }
      if (
        status.playing &&
        status.duration > 0 &&
        notificationActiveRef.current &&
        Math.abs(status.duration - lastNotifiedDurationRef.current) >= 1
      ) {
        lastNotifiedDurationRef.current = status.duration;
        updateNotification(
          'playing',
          status.currentTime,
          currentTrackRef.current,
          status.duration,
        );
      }
      if (!status.playing) {
        if (
          crossfadeIntervalRef.current !== null ||
          crossfadeIncomingRef.current ||
          crossfadeTriggeredRef.current
        ) {
          cancelPendingCrossfade();
        } else {
          try {
            const inactiveSlot = activeAudioSlotRef.current === 'a'
              ? audioRefB.current
              : audioRefA.current;
            inactiveSlot?.pause();
            inactiveSlot?.setVolume(0);
          } catch {
            // Inactive slot cleanup is best-effort.
          }
        }
        try {
          audioRef.current?.setVolume(
            effectiveTrackVolume(
              playerVolumeRef.current,
              currentTrackRef.current,
              replayGainEnabledRef.current,
            ),
          );
        } catch {
          // Volume restoration is best-effort.
        }
      }
      if (status.playing && status.duration > 0) {
        const abBounds = normalizeAbLoopBounds(
          abLoopRef.current.a,
          abLoopRef.current.b,
          status.duration,
        );
        if (
          abBounds &&
          status.currentTime >= abBounds.b &&
          monotonicWallTime() - lastAbLoopSeekAtRef.current >= 350
        ) {
          lastAbLoopSeekAtRef.current = monotonicWallTime();
          try {
            flushPendingListeningSeconds();
            playbackCurrentTimeRef.current = abBounds.a;
            lastListeningPositionRef.current = abBounds.a;
            lastListeningWallTimeRef.current = monotonicWallTime();
            audioRef.current?.seekToTime(abBounds.a);
            setPlayback((current) => ({ ...current, currentTime: abBounds.a }));
            updateNotification('playing', abBounds.a, currentTrackRef.current, status.duration);
          } catch {
            // A-B loop seek is best-effort.
          }
          return;
        }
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
        if (pendingSeconds >= LISTENING_FLUSH_INTERVAL_SECONDS) {
          const secondsToPersist = Math.floor(pendingSeconds);
          pendingListeningSecondsRef.current.set(trackId, pendingSeconds - secondsToPersist);
          void updateLibrary((currentTracks) =>
            currentTracks.map((track) => {
              if (track.id !== trackId) return track;
              const date = new Date();
              const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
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
          !stopAfterCurrentTrackRef.current &&
          !abBounds
        ) {
          const nextIndex = nextAvailableQueueIndex(
            playbackQueueRef.current,
            trackId,
            1,
            isRepeatAll,
          );
          const nextTrack =
            nextIndex >= 0 ? playbackQueueRef.current[nextIndex] : undefined;
          if (!nextTrack || nextTrack.unavailable === true) {
            try {
              audioRef.current?.setVolume(
                effectiveTrackVolume(
                  playerVolumeRef.current,
                  currentTrackRef.current,
                  replayGainEnabledRef.current,
                ),
              );
            } catch {
              // Volume restoration is best-effort.
            }
            return;
          }
          incomingTrackRef.current = nextTrack;
          setIncomingTrack(nextTrack);
          crossfadeTriggeredRef.current = true;
          crossfadeIncomingRef.current = true;
          const initialIncomingSlot = activeAudioSlotRef.current === 'a' ? 'b' : 'a';
          const initialIncomingHandle =
            initialIncomingSlot === 'a' ? audioRefA.current : audioRefB.current;
          if (
            incomingSlotLoadedTrackIdRef.current === nextTrack.id &&
            initialIncomingHandle
          ) {
            try {
              if (Platform.OS !== 'web' && audioContext?.state === 'suspended') {
                void audioContext.resume().catch(() => undefined);
              }
              initialIncomingHandle.setPlaybackRate(playbackSpeedRef.current);
              initialIncomingHandle.setVolume(0);
              initialIncomingHandle.seekToTime(0);
              initialIncomingHandle.play();
            } catch {
              // Best-effort start of preloaded incoming crossfade track.
            }
          }
          if (crossfadeIntervalRef.current !== null) {
            clearInterval(crossfadeIntervalRef.current);
          }
          let elapsedMs = 0;
          const durationMs = crossfadeSeconds * 1000;
          crossfadeIntervalRef.current = setInterval(() => {
            if (
              !crossfadeIncomingRef.current ||
              currentTrackIdRef.current !== trackId ||
              incomingTrackRef.current?.id !== nextTrack.id
            ) {
              cancelPendingCrossfade();
              if (currentTrackIdRef.current === trackId) {
                try {
                  audioRef.current?.setVolume(
                    effectiveTrackVolume(
                      playerVolumeRef.current,
                      currentTrackRef.current,
                      replayGainEnabledRef.current,
                    ),
                  );
                } catch {
                  // Active-slot volume restoration is best-effort.
                }
              }
              return;
            }
            elapsedMs += 100;
            const gains = reviewHelpers.crossfadeGains(elapsedMs, durationMs);
            const currentSlot = activeAudioSlotRef.current;
            const liveVolume = playerVolumeRef.current;
            try {
              audioRef.current?.setVolume(
                effectiveTrackVolume(
                  liveVolume,
                  currentTrackRef.current,
                  replayGainEnabledRef.current,
                ) * gains.outgoing,
              );
              const incomingSlotHandle = currentSlot === 'a'
                ? audioRefB.current
                : audioRefA.current;
              incomingSlotHandle?.setVolume(
                effectiveTrackVolume(
                  liveVolume,
                  nextTrack,
                  replayGainEnabledRef.current,
                ) * gains.incoming,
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
                const incomingSlotHandle = currentSlot === 'a'
                  ? audioRefB.current
                  : audioRefA.current;
                incomingSlotHandle?.setVolume(
                  effectiveTrackVolume(
                    liveVolume,
                    nextTrack,
                    replayGainEnabledRef.current,
                  ),
                );
              } catch {
                // Volume fading is best-effort if the platform handle rejects it.
              }
              const incomingSlot = currentSlot === 'a' ? 'b' : 'a';
              const incomingHandle = incomingSlot === 'a' ? audioRefA.current : audioRefB.current;
              const outgoingHandle = currentSlot === 'a' ? audioRefA.current : audioRefB.current;
              outgoingHandle?.pause();
              flushPendingListeningSeconds();
              crossfadeIncomingRef.current = false;
              crossfadeTriggeredRef.current = false;
              incomingSlotLoadedTrackIdRef.current = null;
              listeningTrackRef.current = null;
              lastListeningPositionRef.current = 0;
              lastListeningWallTimeRef.current = 0;
              currentTrackIdRef.current = nextTrack.id;
              currentTrackRef.current = nextTrack;
              lastNotifiedDurationRef.current = nextTrack.duration ?? 0;
              lastRecordedPlayTrackRef.current = null;
              activeAudioSlotRef.current = incomingSlot;
              setActiveAudioSlot(incomingSlot);
              audioRef.current = incomingHandle;
              incomingTrackRef.current = null;
              abLoopRef.current = { a: null, b: null };
              setAbLoop({ a: null, b: null });
              if (equalizerPreampGainRef.current) {
                equalizerPreampGainRef.current.gain.value = replayGainEnabledRef.current
                  ? replayGainToLinear(nextTrack.replayGainDb)
                  : 1;
              }
              setCurrentTrack(nextTrack);
              setIncomingTrack(null);
              playbackCurrentTimeRef.current = 0;
              playbackDurationRef.current = nextTrack.duration ?? 0;
              playbackPlayingRef.current = true;
              setPlayback({ currentTime: 0, duration: nextTrack.duration ?? 0, playing: true });
              incomingHandle?.setPlaybackRate(playbackSpeedRef.current);
              incomingHandle?.play();
              updateNotification('playing', 0, nextTrack, nextTrack.duration ?? 0);
            }
          }, 100);
        }
      }
  }, [
    audioContext,
    cancelPendingCrossfade,
    crossfadeSeconds,
    flushPendingListeningSeconds,
    isRepeatAll,
    isRepeating,
    setNotice,
    updateLibrary,
    updateNotification,
  ]);

  const onAudioLoad = useCallback((
    trackId: string,
    slot: 'a' | 'b',
  ) => {
    const isActiveSlot = slot === activeAudioSlotRef.current;
    if (isActiveSlot && currentTrackIdRef.current !== trackId) return;
    if (!isActiveSlot && incomingTrackRef.current?.id !== trackId) return;
    const element = slot === 'a' ? audioRefA.current : audioRefB.current;
    if (!element) {
      setNotice('The audio player did not initialize correctly.');
      return;
    }
    if (!isActiveSlot) {
      incomingSlotLoadedTrackIdRef.current = trackId;
    }
    const restoringActiveSlot = isActiveSlot && restoredPositionRef.current !== null;
    let shouldStartPlayback = true;
    if (restoringActiveSlot) {
      const restoredPositionValue = restoredPositionRef.current;
      if (restoredPositionValue === null) return;
      const restoredPosition = restoredPositionValue;
      const shouldAutoPlay = restorePlayOnLoadRef.current;
      restoredPositionRef.current = null;
      restorePlayOnLoadRef.current = false;
      try {
        element.seekToTime(restoredPosition);
      } catch {
        // Restored playback position is best-effort.
      }
      playbackCurrentTimeRef.current = restoredPosition;
      if (!shouldAutoPlay) {
        shouldStartPlayback = false;
        playbackPlayingRef.current = false;
        setPlayback((status) => ({
          ...status,
          currentTime: restoredPosition,
          playing: false,
        }));
        try {
          element.pause();
        } catch {
          // Paused restoration is best-effort if the platform handle rejects it.
        }
        updateNotification('paused', restoredPosition, currentTrackRef.current);
      } else {
        setPlayback((status) => ({
          ...status,
          currentTime: restoredPosition,
        }));
      }
    }

    try {
      if (Platform.OS === 'web') {
        element.setPlaybackRate(playbackSpeed);
        const targetTrack = isActiveSlot
          ? currentTrackRef.current
          : incomingTrackRef.current;
        element.setVolume(
          crossfadeIncomingRef.current
            ? 0
            : effectiveTrackVolume(
                playerVolume,
                targetTrack,
                replayGainEnabledRef.current,
              ),
        );
        if (isActiveSlot && shouldStartPlayback) {
          element.play();
          updateNotification('playing', playbackCurrentTimeRef.current, currentTrackRef.current);
        } else if (!isActiveSlot && crossfadeIncomingRef.current) {
          element.setVolume(0);
          element.play();
        }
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

      const slotSourceRef = slot === 'a' ? equalizerSourceA : equalizerSourceB;
      const slotElementRef = slot === 'a' ? equalizerElementA : equalizerElementB;
      const otherSourceRef = slot === 'a' ? equalizerSourceB : equalizerSourceA;
      let newlyCreatedSource: MediaElementAudioSourceNode | null = null;
      let nextPreamp: GainNode | null = null;
      const nextFilters: BiquadFilterNode[] = [];
      try {
        if (!slotSourceRef.current || slotElementRef.current !== element) {
          slotSourceRef.current?.disconnect();
          newlyCreatedSource = audioContext.createMediaElementSource(element);
          slotSourceRef.current = newlyCreatedSource;
          slotElementRef.current = element;
        } else {
          slotSourceRef.current.disconnect();
        }
        const activeSource = slotSourceRef.current;

        if (!isActiveSlot) {
          if (equalizerPreampGainRef.current) {
            activeSource.connect(equalizerPreampGainRef.current);
          } else if (equalizerFilters.current.length > 0) {
            activeSource.connect(equalizerFilters.current[0]);
          } else {
            activeSource.connect(audioContext.destination);
          }
        } else {
          if (
            !equalizerPreampGainRef.current ||
            equalizerFilters.current.length !== EQUALIZER_BANDS.length
          ) {
            equalizerPreampGainRef.current?.disconnect();
            equalizerFilters.current.forEach((filter) => filter.disconnect());
            nextPreamp = audioContext.createGain();
            EQUALIZER_BANDS.forEach((band, index) => {
              const filter = audioContext.createBiquadFilter();
              filter.type = 'peaking';
              filter.frequency.value = band.frequency;
              filter.Q.value = 1;
              filter.gain.value = equalizerSettings.enabled ? equalizerSettings.bands[index] : 0;
              nextFilters.push(filter);
            });
            nextPreamp.connect(nextFilters[0]);
            for (let index = 0; index < nextFilters.length - 1; index += 1) {
              nextFilters[index].connect(nextFilters[index + 1]);
            }
            nextFilters[nextFilters.length - 1].connect(audioContext.destination);
            equalizerPreampGainRef.current = nextPreamp;
            equalizerFilters.current = nextFilters;
          } else {
            equalizerFilters.current.forEach((filter, index) => {
              filter.gain.value = equalizerSettings.enabled ? equalizerSettings.bands[index] : 0;
            });
          }

          equalizerPreampGainRef.current.gain.value = replayGainEnabledRef.current
            ? replayGainToLinear(currentTrackRef.current?.replayGainDb)
            : 1;
          activeSource.connect(equalizerPreampGainRef.current);
          if (otherSourceRef.current && incomingTrackRef.current) {
            otherSourceRef.current.disconnect();
            otherSourceRef.current.connect(equalizerPreampGainRef.current);
          }
        }
      } catch (error) {
        newlyCreatedSource?.disconnect();
        nextPreamp?.disconnect();
        nextFilters.forEach((filter) => filter.disconnect());
        if (isActiveSlot) {
          otherSourceRef.current?.disconnect();
          equalizerPreampGainRef.current?.disconnect();
          equalizerPreampGainRef.current = null;
          equalizerFilters.current.forEach((filter) => filter.disconnect());
          equalizerFilters.current = [];
        }
        const fallbackSource = slotSourceRef.current;
        if (fallbackSource) {
          try {
            fallbackSource.disconnect();
            fallbackSource.connect(audioContext.destination);
            setNotice(`Equalizer unavailable; playing without processing: ${errorMessage(error)}`);
          } catch (fallbackError) {
            slotSourceRef.current = null;
            slotElementRef.current = null;
            setNotice(
              `Equalizer and direct audio fallback are unavailable: ${errorMessage(fallbackError)}`,
            );
          }
        } else if (isActiveSlot) {
          setNotice(`Equalizer unavailable; playing without processing: ${errorMessage(error)}`);
        }
      }

      void (async () => {
        if (isActiveSlot && currentTrackIdRef.current !== trackId) return;
        if (!shouldStartPlayback && isActiveSlot) return;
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
          if (isActiveSlot) updateNotification('playing', playbackCurrentTimeRef.current, currentTrackRef.current);
        } catch (error) {
          setNotice(`Could not start audio playback: ${errorMessage(error)}`);
        }
      })();
    } catch (error) {
      setNotice(`Could not apply the equalizer: ${errorMessage(error)}`);
    }
  }, [audioContext, equalizerSettings, playerVolume, playbackSpeed, setNotice, updateNotification]);

  const onAudioError = (trackId: string, error: Error) => {
    if (currentTrackIdRef.current !== trackId) return;
    playbackPlayingRef.current = false;
    setPlayback((status) => ({ ...status, playing: false }));
    const unavailableTrack = tracksRef.current.find((track) => track.id === trackId);
    const classifiedReason = (
      unavailableTrack?.unavailableReason ??
      reviewHelpers.classifyAudioError(error)
    ) as 'missing' | 'permission' | 'unsupported' | 'network' | 'unknown';

    flushPendingListeningSeconds();
    cancelPendingCrossfade();
    if (classifiedReason === 'network' || classifiedReason === 'unknown') {
      try {
        const inactiveSlot = activeAudioSlotRef.current === 'a'
          ? audioRefB.current
          : audioRefA.current;
        inactiveSlot?.pause();
        inactiveSlot?.setVolume(0);
        audioRef.current?.pause();
      } catch {
        // Recoverable error transport pause is best-effort.
      }
      setNotice(
        classifiedReason === 'network'
          ? 'Playback stopped because the audio stream timed out or lost connectivity. Tap play to retry.'
          : `Playback stopped unexpectedly (${errorMessage(error)}). Tap play to retry.`,
      );
      updateNotification('paused', playbackCurrentTimeRef.current, currentTrackRef.current);
      return;
    }

    void updateLibrary((currentTracks) =>
      currentTracks.map((track) =>
        track.id === trackId
          ? { ...track, unavailable: true, unavailableReason: classifiedReason }
          : track,
      ),
    ).catch(() => undefined);

    try {
      audioRefA.current?.pause();
      audioRefB.current?.pause();
      audioRefA.current?.setVolume(0);
      audioRefB.current?.setVolume(0);
    } catch {
      // Failed-source transport cleanup is best-effort.
    }

    const { remainingQueue, nextTrack } = resolveErrorFallbackQueue(
      playbackQueueRef.current,
      trackId,
      isRepeating,
      isRepeatAll,
    );
    setPlaybackQueueSynced(remainingQueue);
    const reason =
      classifiedReason === 'permission'
        ? 'Source folder access was revoked.'
        : classifiedReason === 'unsupported'
          ? 'Its audio format is unsupported.'
          : 'The source file is missing or no longer accessible.';
    if (nextTrack) {
      setNotice(`Skipped unavailable track: ${reason}`);
      playTrack(nextTrack, remainingQueue);
      return;
    }
    clearCurrentPlayback(false);
    setNotice(`Could not play this track: ${reason}`);
    hideNotification();
  };

  const onAudioPlay = (trackId: string) => {
    if (currentTrackIdRef.current !== trackId) return;
    playbackPlayingRef.current = true;
    if (crossfadeIntervalRef.current === null) {
      try {
        audioRef.current?.setVolume(
          effectiveTrackVolume(
            playerVolume,
            currentTrackRef.current,
            replayGainEnabledRef.current,
          ),
        );
      } catch {
        // Active-slot volume restoration is best-effort.
      }
    }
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
    updateNotification('playing', playbackCurrentTimeRef.current, currentTrackRef.current);
  };

  const onAudioPause = (trackId: string) => {
    if (currentTrackIdRef.current !== trackId) return;
    flushPendingListeningSeconds();
    listeningTrackRef.current = null;
    lastListeningWallTimeRef.current = 0;
    playbackPlayingRef.current = false;
    setPlayback((status) => ({ ...status, playing: false }));
    if (notificationActiveRef.current) {
      updateNotification('paused', playbackCurrentTimeRef.current, currentTrackRef.current);
    }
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
    const currentSlot = activeAudioSlotRef.current;
    try {
      const inactiveSlot = currentSlot === 'a'
        ? audioRefB.current
        : audioRefA.current;
      inactiveSlot?.pause();
      inactiveSlot?.setVolume(0);
    } catch {
      // End-of-track cleanup is best-effort.
    }
    listeningTrackRef.current = null;
    lastListeningPositionRef.current = 0;
    try {
      audioRef.current?.setVolume(
        effectiveTrackVolume(
          playerVolume,
          currentTrackRef.current,
          replayGainEnabledRef.current,
        ),
      );
    } catch {
      // Volume restore is best-effort.
    }
    playbackPlayingRef.current = false;
    setPlayback((status) => ({ ...status, playing: false }));
    if (stopAfterCurrentTrackRef.current) {
      stopAfterCurrentTrackRef.current = false;
      setStopAfterCurrentTrack(false);
      playbackCurrentTimeRef.current = playbackDurationRef.current;
      setPlayback((status) => ({ ...status, currentTime: status.duration, playing: false }));
      setNotice('Playback stopped after the current song.');
      hideNotification({ reportError: true });
      return;
    }
    abLoopRef.current = { a: null, b: null };
    setAbLoop({ a: null, b: null });
    const nextIncomingTrack = incomingTrackRef.current;
    if (gaplessPlayback && nextIncomingTrack && nextIncomingTrack.unavailable !== true) {
      const incomingSlot = currentSlot === 'a' ? 'b' : 'a';
      const incomingHandle =
        incomingSlot === 'a' ? audioRefA.current : audioRefB.current;
      currentTrackIdRef.current = nextIncomingTrack.id;
      currentTrackRef.current = nextIncomingTrack;
      lastNotifiedDurationRef.current = nextIncomingTrack.duration ?? 0;
      lastRecordedPlayTrackRef.current = null;
      activeAudioSlotRef.current = incomingSlot;
      setActiveAudioSlot(incomingSlot);
      audioRef.current = incomingHandle;
      incomingTrackRef.current = null;
      incomingSlotLoadedTrackIdRef.current = null;
      setCurrentTrack(nextIncomingTrack);
      setIncomingTrack(null);
      if (equalizerPreampGainRef.current) {
        equalizerPreampGainRef.current.gain.value = replayGainEnabledRef.current
          ? replayGainToLinear(nextIncomingTrack.replayGainDb)
          : 1;
      }
      try {
        incomingHandle?.seekToTime(0);
      } catch {
        // Rewinding the preloaded gapless slot is best-effort.
      }
      incomingHandle?.setVolume(
        effectiveTrackVolume(
          playerVolumeRef.current,
          nextIncomingTrack,
          replayGainEnabledRef.current,
        ),
      );
      incomingHandle?.setPlaybackRate(playbackSpeedRef.current);
      incomingHandle?.play();
      playbackCurrentTimeRef.current = 0;
      playbackDurationRef.current = nextIncomingTrack.duration ?? 0;
      playbackPlayingRef.current = true;
      setPlayback({
        currentTime: 0,
        duration: nextIncomingTrack.duration ?? 0,
        playing: true,
      });
      updateNotification(
        'playing',
        0,
        nextIncomingTrack,
        nextIncomingTrack.duration ?? 0,
      );
      return;
    }
    const queue = playbackQueueRef.current;
    const nextIndex = nextAvailableQueueIndex(queue, trackId, 1, isRepeatAll);
    if (nextIndex >= 0) {
      playTrack(queue[nextIndex]);
    } else {
      playbackCurrentTimeRef.current = playbackDurationRef.current;
      playbackPlayingRef.current = false;
      setPlayback((status) => ({ ...status, currentTime: status.duration, playing: false }));
      hideNotification({ reportError: true });
    }
  };

  useEffect(() => {
    notificationActions.current = {
      play: () => resumeActivePlayback(currentTrackRef.current),
      pause: () => pauseActivePlayback(),
      next: () => moveTrack(1),
      previous: () => moveTrack(-1),
      seek: (seconds) => seekTo(seconds),
      skipForward: (seconds) => {
        const step = Number.isFinite(seconds) && seconds > 0 ? seconds : 15;
        seekTo(playbackCurrentTimeRef.current + step);
      },
      skipBackward: (seconds) => {
        const step = Number.isFinite(seconds) && seconds > 0 ? seconds : 15;
        seekTo(playbackCurrentTimeRef.current - step);
      },
      stop: () => stopPlayback(),
      dismiss: () => {
        flushPendingListeningSeconds();
        cancelPendingCrossfade();
        try {
          const inactiveSlot = activeAudioSlotRef.current === 'a'
            ? audioRefB.current
            : audioRefA.current;
          inactiveSlot?.pause();
          inactiveSlot?.setVolume(0);
          audioRef.current?.pause();
        } catch {
          // Notification dismiss cleanup is best-effort.
        }
        restorePlayOnLoadRef.current = false;
        listeningTrackRef.current = null;
        lastListeningPositionRef.current = 0;
        lastListeningWallTimeRef.current = 0;
        playbackPlayingRef.current = false;
        setPlayback((status) => ({ ...status, playing: false }));
        persistPlaybackSession();
        hideNotification({ reportError: true });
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
      PlaybackNotificationManager.addEventListener('playbackNotificationSkipForward', (event) =>
        notificationActions.current.skipForward(event.value),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationSkipBackward', (event) =>
        notificationActions.current.skipBackward(event.value),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationStop', () =>
        notificationActions.current.stop(),
      ),
      PlaybackNotificationManager.addEventListener('playbackNotificationDismissed', () =>
        notificationActions.current.dismiss(),
      ),
    ];

    if (
      Platform.OS === 'web' &&
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator
    ) {
      const session = navigator.mediaSession;
      try {
        session.setActionHandler('play', () => notificationActions.current.play());
        session.setActionHandler('pause', () => notificationActions.current.pause());
        session.setActionHandler('nexttrack', () => notificationActions.current.next());
        session.setActionHandler('previoustrack', () => notificationActions.current.previous());
        session.setActionHandler('stop', () => notificationActions.current.stop());
        session.setActionHandler('seekto', (details) => {
          if (typeof details.seekTime === 'number') {
            notificationActions.current.seek(details.seekTime);
          }
        });
        session.setActionHandler('seekforward', (details) =>
          notificationActions.current.skipForward(details.seekOffset ?? 15),
        );
        session.setActionHandler('seekbackward', (details) =>
          notificationActions.current.skipBackward(details.seekOffset ?? 15),
        );
      } catch {
        // Ignore unsupported browser MediaSession action handlers.
      }
    }

    return () => {
      subscriptions.forEach((subscription) => subscription.remove());
      if (
        Platform.OS === 'web' &&
        typeof navigator !== 'undefined' &&
        'mediaSession' in navigator
      ) {
        const actions: MediaSessionAction[] = [
          'play',
          'pause',
          'nexttrack',
          'previoustrack',
          'stop',
          'seekto',
          'seekforward',
          'seekbackward',
        ];
        actions.forEach((action) => {
          try {
            navigator.mediaSession.setActionHandler(action, null);
          } catch {
            // Best-effort MediaSession action cleanup.
          }
        });
      }
    };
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
      deferMetadata = true,
      onProgress,
      onEnrichedTracks,
    }: {
      showNotice?: boolean;
      copyToAppStorage?: boolean;
      deferMetadata?: boolean;
      onProgress?: (processed: number, total: number) => void;
      onEnrichedTracks?: (tracks: Track[]) => void;
    } = {},
  ) => {
    const { knownSourceUris, tracksBySourceUri } = trackSourceIndexRef.current;
    const unavailableTracksBySourceUri = new Map<string, Track>();
    if (Platform.OS !== 'web') {
      for (const asset of assets) {
        if (!asset.sourceUri || unavailableTracksBySourceUri.has(asset.sourceUri)) continue;
        const track = tracksBySourceUri.get(asset.sourceUri);
        if (!track) continue;
        try {
          if (!new File(track.uri).exists) {
            unavailableTracksBySourceUri.set(asset.sourceUri, track);
          }
        } catch (error) {
          unavailableTracksBySourceUri.set(asset.sourceUri, track);
          console.warn(
            `Could not check whether ${track.fileName} is available: ${errorMessage(error)}`,
          );
        }
      }
    }
    const audioAssets = assets
      .map((asset) => ({
        ...asset,
        name: normalizeImportedFileName(asset.name, asset.mimeType),
      }))
      .filter(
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
      return {
        importedCount: 0,
        failedCount: 0,
        firstImportError: '',
        metadataReadFailures: 0,
        firstMetadataReadError: '',
      };
    }

    const musicDirectory =
      Platform.OS === 'web' || !copyToAppStorage
        ? null
        : new Directory(Paths.document, MUSIC_FOLDER);
    musicDirectory?.create({ intermediates: true, idempotent: true });

    type PreparedAudioTrack = {
      track: Track;
      metadataFile: File | Blob | null;
      name: string;
    };
    const importedTracks: Track[] = [];
    const pendingMetadataItems: { track: Track; metadataFile: File | Blob }[] = [];
    let metadataReadFailures = 0;
    let firstMetadataReadError = '';
    let importFailures = 0;
    let firstImportError = '';
    let metadataPersistenceError = '';
    let processedCount = 0;
    const importConcurrency = MUSIC_SCAN_BATCH_SIZE;
    for (let offset = 0; offset < audioAssets.length; offset += importConcurrency) {
      const batch = audioAssets.slice(offset, offset + importConcurrency);
      const batchPrepared: PreparedAudioTrack[] = [];
      await Promise.all(batch.map(async (asset, batchIndex) => {
        const assetIndex = offset + batchIndex;
        const fallback = trackDetails(asset.name);
        const unavailableTrack = asset.sourceUri
          ? unavailableTracksBySourceUri.get(asset.sourceUri)
          : undefined;
        const id = unavailableTrack?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const addedAt = unavailableTrack?.addedAt ?? Date.now() + assetIndex;
        let savedWebAudioId: string | null = null;
        let createdWebUrl: string | null = null;
        let copiedFile: File | null = null;
        try {
          let importedTrack: Track;
          let metadataFile: File | Blob | null = null;
          if (Platform.OS === 'web') {
            if (!asset.file) {
              throw new Error(`The browser could not access ${asset.name}. Please choose it again.`);
            }
            await saveWebAudio(id, asset.file);
            savedWebAudioId = id;
            const uri = makeWebObjectUrl(asset.file);
            createdWebUrl = uri;
            metadataFile = asset.file;
            importedTrack = {
              id,
              uri,
              fileName: asset.name,
              sourceUri: asset.sourceUri,
              ...fallbackTrackMetadata(asset.file, fallback, !deferMetadata),
              addedAt,
            };
          } else {
            if (!asset.uri) {
              throw new Error(`The selected audio file ${asset.name} is not available.`);
            }
            let trackUri = asset.uri;
            let sourceFileForMetadata: File | null = null;
            if (copyToAppStorage) {
              const safeName = asset.name.replace(/[\\/:*?"<>|#?%]/g, '_') || 'audio';
              const destination = new File(musicDirectory!, `${id}-${safeName}`);
              copiedFile = destination;
              await copySourceFileToDestination(asset.uri, destination);
              trackUri = destination.uri;
              sourceFileForMetadata = destination;
            } else {
              sourceFileForMetadata = new File(asset.uri);
              trackUri = asset.uri;
            }
            metadataFile = sourceFileForMetadata;
            importedTrack = {
              ...unavailableTrack,
              unavailable: false,
              unavailableReason: undefined,
              id,
              uri: trackUri,
              fileName: asset.name,
              sourceUri: copyToAppStorage ? asset.sourceUri : trackUri,
              ...fallbackTrackMetadata(sourceFileForMetadata, fallback, !deferMetadata),
              addedAt,
            };
          }

          batchPrepared.push({ track: importedTrack, metadataFile, name: asset.name });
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
              console.warn(`Could not clean up ${asset.name}: ${errorMessage(cleanupError)}`);
            }
          }
          if (copiedFile?.exists) {
            try {
              copiedFile.delete();
            } catch (cleanupError) {
              console.warn(`Could not clean up ${asset.name}: ${errorMessage(cleanupError)}`);
            }
          }
        } finally {
          processedCount += 1;
          onProgress?.(processedCount, audioAssets.length);
        }
      }));

      if (batchPrepared.length > 0) {
        const batchTracks = batchPrepared.map(({ track }) => track);
        await persistImportedTracks(batchTracks);
        importedTracks.push(...batchTracks);
        if (deferMetadata && !onEnrichedTracks) {
          for (const item of batchPrepared) {
            if (item.metadataFile) {
              pendingMetadataItems.push({ track: item.track, metadataFile: item.metadataFile });
            }
          }
        } else {
          const enrichedTracks: Track[] = [];
          await Promise.all(batchPrepared.map(async ({ track, metadataFile, name }) => {
            if (!metadataFile) return;
            try {
              const metadata = await readTrackMetadata(
                metadataFile,
                track,
                track.id,
                makeWebObjectUrl,
                cleanup.copiedFiles,
              );
              if (
                Platform.OS === 'web' &&
                metadata.artworkUri &&
                track.artworkUri?.startsWith('blob:') &&
                track.artworkUri !== metadata.artworkUri
              ) {
                revokeWebObjectUrl(track.artworkUri);
              }
              enrichedTracks.push({ ...track, ...metadata });
            } catch (error) {
              metadataReadFailures += 1;
              firstMetadataReadError ||= `${name}: ${errorMessage(error)}`;
              console.warn(`Could not read audio tags for ${name}: ${errorMessage(error)}`);
            }
          }));
          if (enrichedTracks.length > 0) {
            if (onEnrichedTracks) {
              onEnrichedTracks(enrichedTracks);
            } else {
              try {
                await persistImportedTracks(enrichedTracks);
              } catch (error) {
                metadataPersistenceError ||= errorMessage(error);
              }
            }
          }
        }
      }
      await yieldToUi();
    }

    if (pendingMetadataItems.length > 0) {
      enqueueMetadataEnrichment(pendingMetadataItems);
    }

    if (importedTracks.length === 0 && importFailures > 0) {
      if (showNotice) setNotice(`Could not add songs: ${firstImportError}`);
      return {
        importedCount: 0,
        failedCount: importFailures,
        firstImportError,
        metadataReadFailures,
        firstMetadataReadError,
      };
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
              }; filename details were used where possible${
                firstMetadataReadError ? ` (${firstMetadataReadError})` : ''
              }.`
            : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    }
    return {
      importedCount: importedTracks.length,
      failedCount: importFailures,
      firstImportError,
      metadataReadFailures,
      firstMetadataReadError,
    };
  }, [enqueueMetadataEnrichment, makeWebObjectUrl, persistImportedTracks]);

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
      const result = await processPendingMusicAiTracks(
        tracksToReanalyze.length,
        { waitForCurrent: true },
      );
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

  const scanDirectoryInBatches = useCallback(async ({
    root,
    shouldSkipUri,
    shouldStop,
    skipIosInternalFolders = false,
    onFound,
    onBatch,
  }: {
    root: Directory;
    shouldSkipUri?: (uri: string) => boolean;
    shouldStop: () => boolean;
    skipIosInternalFolders?: boolean;
    onFound?: () => void;
    onBatch: (batch: ImportAudioAsset[]) => Promise<void>;
  }) => {
    const pendingDirectories = [root];
    const visitedDirectories = new Set([root.uri]);
    const assets: ImportAudioAsset[] = [];
    let directoryScanFailures = 0;
    let firstDirectoryScanError = '';

    scanLoop: while (pendingDirectories.length > 0) {
      if (shouldStop()) break;
      const directory = pendingDirectories.pop()!;
      try {
        for await (const result of listDirectoryEntries(directory)) {
          if (shouldStop()) break scanLoop;
          if ('error' in result) {
            directoryScanFailures += 1;
            firstDirectoryScanError ||= result.error;
            continue;
          }
          const entry = result.entry;
          if (entry instanceof Directory) {
            if (
              skipIosInternalFolders &&
              Platform.OS === 'ios' &&
              directory.uri === root.uri &&
              [MUSIC_FOLDER, ARTWORK_FOLDER].includes(entry.name)
            ) {
              continue;
            }
            if (!visitedDirectories.has(entry.uri)) {
              visitedDirectories.add(entry.uri);
              pendingDirectories.push(entry);
            }
          } else {
            if (shouldSkipUri?.(entry.uri)) continue;
            const asset = extractAudioEntryAsset(entry);
            if (!asset) continue;
            assets.push(asset);
            onFound?.();
            if (assets.length >= MUSIC_SCAN_BATCH_SIZE) {
              await onBatch(assets.splice(0, assets.length));
            }
          }
        }
      } catch (error) {
        directoryScanFailures += 1;
        firstDirectoryScanError ||= errorMessage(error);
      }
      await yieldToUi();
    }

    if (assets.length > 0 && !shouldStop()) {
      await onBatch(assets.splice(0, assets.length));
    }

    return { directoryScanFailures, firstDirectoryScanError };
  }, []);

  const cancelMusicImport = () => {
    cancelMusicImportRef.current = true;
    setNotice('Stopping the music import after the current batch…');
  };

  const importSongs = async () => {
    if (isImportingRef.current || isImporting || importPickerActiveRef.current) return;
    setNotice('');
    try {
      importPickerActiveRef.current = true;
      isPickingSystemMediaRef.current = true;
      let result: DocumentPicker.DocumentPickerResult;
      try {
        result = await DocumentPicker.getDocumentAsync({
          type: '*/*',
          multiple: true,
          copyToCacheDirectory: Platform.OS === 'ios',
        });
      } finally {
        isPickingSystemMediaRef.current = false;
        importPickerActiveRef.current = false;
      }
      if (result.canceled || result.assets.length === 0) return;

      const selectedAssets: ImportAudioAsset[] = result.assets.map(({ name, uri, file, mimeType }) => ({
        name: normalizeImportedFileName(name, mimeType),
        uri,
        file,
        mimeType,
      }));
      const supportedAssets = selectedAssets.filter(isAudioAsset);
      if (supportedAssets.length === 0) {
        setNotice('No supported audio files were selected.');
        return;
      }
      if (isImportingRef.current) {
        setNotice('Another import is already in progress.');
        return;
      }

      isImportingRef.current = true;
      cancelMusicImportRef.current = false;
      setIsImporting(true);
      setImportProgress({
        processed: 0,
        total: supportedAssets.length,
        label: 'Adding songs',
      });

      void (async () => {
        const copiedFiles: File[] = [];
        const savedWebFiles: string[] = [];
        const createdWebUrls: string[] = [];
        let importedCount = 0;
        let failedCount = 0;
        let firstImportError = '';
        try {
          for (let offset = 0; offset < supportedAssets.length; offset += MUSIC_SCAN_BATCH_SIZE) {
            if (cancelMusicImportRef.current) break;
            const batch = supportedAssets.slice(offset, offset + MUSIC_SCAN_BATCH_SIZE);
            const batchResult = await importAudioFiles(
              batch,
              'files',
              { copiedFiles, savedWebFiles, createdWebUrls },
              {
                showNotice: false,
                deferMetadata: true,
                onProgress: (processed) => {
                  setImportProgress({
                    processed: Math.min(supportedAssets.length, offset + processed),
                    total: supportedAssets.length,
                    label: 'Adding songs',
                  });
                },
              },
            );
            importedCount += batchResult.importedCount;
            failedCount += batchResult.failedCount;
            firstImportError ||= batchResult.firstImportError;
            await yieldToUi();
          }

          if (cancelMusicImportRef.current) {
            setNotice(
              `Import stopped. ${importedCount} ${importedCount === 1 ? 'song' : 'songs'} added.`,
            );
          } else if (importedCount === 0 && failedCount > 0) {
            setNotice(`Could not add songs: ${firstImportError}`);
          } else {
            const baseMessage = importedCount === 1
              ? '1 song added to your offline library.'
              : `${importedCount} songs added to your offline library.`;
            setNotice(
              failedCount > 0
                ? `${baseMessage} ${failedCount} ${
                    failedCount === 1 ? 'file could' : 'files could'
                  } not be added${firstImportError ? ` (${firstImportError})` : ''}.`
                : baseMessage,
            );
          }
        } catch (error) {
          setNotice(`Could not import songs: ${errorMessage(error)}`);
        } finally {
          isImportingRef.current = false;
          setIsImporting(false);
          setImportProgress(null);
        }
      })();
    } catch (error) {
      if (!isPickerCancelled(error)) {
        setNotice(`Could not import songs: ${errorMessage(error)}`);
      }
    }
  };

  const importMusicFolder = async () => {
    if (isImportingRef.current || isImporting || importPickerActiveRef.current) return;
    setNotice('');
    try {
      if (Platform.OS === 'web') {
        importPickerActiveRef.current = true;
        let selectedAssets: ImportAudioAsset[] | null;
        try {
          selectedAssets = await pickWebAudioFolder();
        } finally {
          importPickerActiveRef.current = false;
        }
        if (!selectedAssets) return;
        if (selectedAssets.length === 0) {
          setNotice('No supported audio files were found in that folder.');
          return;
        }
        if (isImportingRef.current) {
          setNotice('Another import is already in progress.');
          return;
        }
        isImportingRef.current = true;
        cancelMusicImportRef.current = false;
        setIsImporting(true);
        setImportProgress({
          processed: 0,
          total: selectedAssets.length,
          label: 'Importing folder',
        });
        void (async () => {
          const cleanup = {
            copiedFiles: [] as File[],
            savedWebFiles: [] as string[],
            createdWebUrls: [] as string[],
          };
          let importedCount = 0;
          let failedCount = 0;
          let firstImportError = '';
          try {
            for (let offset = 0; offset < selectedAssets.length; offset += MUSIC_SCAN_BATCH_SIZE) {
              if (cancelMusicImportRef.current) break;
              const batch = selectedAssets.slice(offset, offset + MUSIC_SCAN_BATCH_SIZE);
              const batchResult = await importAudioFiles(batch, 'folder', cleanup, {
                showNotice: false,
                deferMetadata: true,
                onProgress: (processed) => {
                  setImportProgress({
                    processed: Math.min(selectedAssets.length, offset + processed),
                    total: selectedAssets.length,
                    label: 'Importing folder',
                  });
                },
              });
              importedCount += batchResult.importedCount;
              failedCount += batchResult.failedCount;
              firstImportError ||= batchResult.firstImportError;
              await yieldToUi();
            }
            setNotice(
              cancelMusicImportRef.current
                ? `Folder import stopped. ${importedCount} ${
                    importedCount === 1 ? 'song' : 'songs'
                  } imported.`
                : importedCount === 0 && failedCount > 0
                  ? `Could not add songs: ${firstImportError}`
                  : `${importedCount} ${importedCount === 1 ? 'song' : 'songs'} imported from the folder.${
                      failedCount > 0
                        ? ` ${failedCount} ${
                            failedCount === 1 ? 'file could' : 'files could'
                          } not be added${firstImportError ? ` (${firstImportError})` : ''}.`
                        : ''
                    }`,
            );
          } catch (error) {
            setNotice(`Could not import folder: ${errorMessage(error)}`);
          } finally {
            isImportingRef.current = false;
            setIsImporting(false);
            setImportProgress(null);
          }
        })();
        return;
      }

      importPickerActiveRef.current = true;
      isPickingSystemMediaRef.current = true;
      let selectedDirectory: Directory;
      try {
        selectedDirectory = await Directory.pickDirectoryAsync();
      } finally {
        isPickingSystemMediaRef.current = false;
        importPickerActiveRef.current = false;
      }
      if (isImportingRef.current) {
        setNotice('Another import is already in progress.');
        return;
      }
      isImportingRef.current = true;
      cancelMusicImportRef.current = false;
      setIsImporting(true);
      setImportProgress({
        processed: 0,
        total: null,
        label: 'Importing folder',
      });

      void (async () => {
        const cleanup = {
          copiedFiles: [] as File[],
          savedWebFiles: [] as string[],
          createdWebUrls: [] as string[],
        };
        let importedCount = 0;
        let failedCount = 0;
        let firstImportError = '';
        let foundCount = 0;
        const knownUris = new Set(
          tracksRef.current
            .filter((track) => !track.unavailable)
            .flatMap((track) =>
              [track.sourceUri, track.uri].filter(Boolean) as string[],
            ),
        );
        try {
          const { directoryScanFailures, firstDirectoryScanError } = await scanDirectoryInBatches({
            root: selectedDirectory,
            shouldSkipUri: (uri) => {
              if (knownUris.has(uri)) return true;
              knownUris.add(uri);
              return false;
            },
            shouldStop: () => cancelMusicImportRef.current,
            onFound: () => {
              foundCount += 1;
              setImportProgress((current) =>
                current ? { ...current, total: foundCount } : current,
              );
            },
            onBatch: async (batch) => {
              try {
                const batchResult = await importAudioFiles(batch, 'folder', cleanup, {
                  showNotice: false,
                  deferMetadata: true,
                });
                importedCount += batchResult.importedCount;
                failedCount += batchResult.failedCount;
                firstImportError ||= batchResult.firstImportError;
              } catch (error) {
                failedCount += batch.length;
                firstImportError ||= errorMessage(error);
              } finally {
                setImportProgress((current) =>
                  current
                    ? { ...current, processed: current.processed + batch.length }
                    : current,
                );
              }
            },
          });

          const scanWarning = formatDirectoryScanWarning(
            directoryScanFailures,
            firstDirectoryScanError,
          ).trim();
          if (cancelMusicImportRef.current) {
            setNotice(
              [
                `Folder import stopped. ${importedCount} ${
                  importedCount === 1 ? 'song' : 'songs'
                } imported.`,
                scanWarning,
              ]
                .filter(Boolean)
                .join(' '),
            );
          } else if (importedCount === 0 && failedCount === 0) {
            setNotice(
              ['No supported audio files were found in that folder.', scanWarning]
                .filter(Boolean)
                .join(' '),
            );
          } else if (importedCount === 0 && failedCount > 0) {
            setNotice(`Could not add songs: ${firstImportError}`);
          } else {
            setNotice(
              [
                `${importedCount} ${importedCount === 1 ? 'song' : 'songs'} imported from the folder.`,
                failedCount > 0
                  ? `${failedCount} ${
                      failedCount === 1 ? 'file could' : 'files could'
                    } not be added${firstImportError ? ` (${firstImportError})` : ''}.`
                  : '',
                scanWarning,
              ]
                .filter(Boolean)
                .join(' '),
            );
          }
        } catch (error) {
          setNotice(`Could not import folder: ${errorMessage(error)}`);
        } finally {
          isImportingRef.current = false;
          setIsImporting(false);
          setImportProgress(null);
        }
      })();
    } catch (error) {
      if (!isPickerCancelled(error)) {
        setNotice(`Could not import folder: ${errorMessage(error)}`);
      }
    }
  };

  const cancelMusicFolderScan = () => {
    cancelMusicFolderScanRef.current = true;
    setNotice('Stopping the scan after the current batch…');
  };

  const scanExistingMusicFolder = async () => {
    if (dropFolderScanLockRef.current) {
      setNotice('A folder scan is already running.');
      return;
    }
    try {
      isPickingSystemMediaRef.current = true;
      let selectedDirectory: Directory;
      try {
        selectedDirectory = await Directory.pickDirectoryAsync();
      } finally {
        isPickingSystemMediaRef.current = false;
      }
      if (dropFolderScanLockRef.current) {
        setNotice('A folder scan is already running.');
        return;
      }
      dropFolderScanLockRef.current = true;
      dropFolderScanQueuedRef.current = false;
      cancelMusicFolderScanRef.current = false;
      setIsScanningDropFolder(true);
      setDropFolderScanProgress({ phase: 'scanning', found: 0, processed: 0 });
      setNotice('');

      void (async () => {
        let importedCount = 0;
        let failedCount = 0;
        let firstImportError = '';
        const knownUris = new Set(
          tracksRef.current
            .filter((track) => !track.unavailable)
            .flatMap((track) =>
              [track.sourceUri, track.uri].filter(Boolean) as string[],
            ),
        );
        try {
          const { directoryScanFailures, firstDirectoryScanError } = await scanDirectoryInBatches({
            root: selectedDirectory,
            shouldSkipUri: (uri) => {
              if (knownUris.has(uri)) return true;
              knownUris.add(uri);
              return false;
            },
            shouldStop: () => cancelMusicFolderScanRef.current,
            onFound: () => {
              setDropFolderScanProgress((progress) =>
                progress ? { ...progress, found: progress.found + 1 } : progress,
              );
            },
            onBatch: async (batch) => {
              let reportedInBatch = 0;
              try {
                const result = await importAudioFiles(
                  batch,
                  'folder',
                  { copiedFiles: [], savedWebFiles: [], createdWebUrls: [] },
                  {
                    copyToAppStorage: false,
                    showNotice: false,
                    deferMetadata: true,
                    onProgress: () => {
                      reportedInBatch += 1;
                      setDropFolderScanProgress((progress) =>
                        progress
                          ? { ...progress, phase: 'importing', processed: progress.processed + 1 }
                          : progress,
                      );
                    },
                  },
                );
                importedCount += result.importedCount;
                failedCount += result.failedCount;
                firstImportError ||= result.firstImportError;
              } catch (error) {
                failedCount += batch.length;
                firstImportError ||= errorMessage(error);
              } finally {
                const unreported = batch.length - reportedInBatch;
                if (unreported > 0) {
                  setDropFolderScanProgress((progress) =>
                    progress
                      ? { ...progress, processed: progress.processed + unreported }
                      : progress,
                  );
                }
                setDropFolderScanProgress((progress) =>
                  progress ? { ...progress, phase: 'scanning' } : progress,
                );
              }
            },
          });

          if (importedCount > 0 && ignoredDropSourcesRef.current.length > 0) {
            const { knownSourceUris } = trackSourceIndexRef.current;
            const nextIgnored = ignoredDropSourcesRef.current.filter(
              (uri) => !knownSourceUris.has(uri),
            );
            if (nextIgnored.length !== ignoredDropSourcesRef.current.length) {
              ignoredDropSourcesRef.current = nextIgnored;
              setIgnoredDropSources(nextIgnored);
              void AsyncStorage.setItem(
                IGNORED_DROP_SOURCES_KEY,
                JSON.stringify(nextIgnored),
              ).catch((persistError: unknown) => {
                console.warn(
                  `Could not update ignored music sources: ${errorMessage(persistError)}`,
                );
              });
            }
          }

          const scanWarning = formatDirectoryScanWarning(
            directoryScanFailures,
            firstDirectoryScanError,
          );
          if (cancelMusicFolderScanRef.current) {
            setNotice(
              `Folder scan stopped. ${importedCount} ${
                importedCount === 1 ? 'song was' : 'songs were'
              } added${failedCount > 0 ? `; ${failedCount} could not be added${firstImportError ? ` (${firstImportError})` : ''}` : ''}.${scanWarning}`,
            );
          } else if (importedCount > 0 || failedCount > 0) {
            setNotice(
              `${importedCount} ${
                importedCount === 1 ? 'song was' : 'songs were'
              } added without copying audio into WaveDeck${
                failedCount > 0
                  ? `; ${failedCount} could not be added${firstImportError ? ` (${firstImportError})` : ''}`
                  : ''
              }.${scanWarning}`,
            );
          } else {
            setNotice(
              `Folder scan complete. No new audio files were found.${scanWarning}`,
            );
          }
        } catch (error) {
          setNotice(`Could not scan existing music folder: ${errorMessage(error)}`);
        } finally {
          setIsScanningDropFolder(false);
          setDropFolderScanProgress(null);
          dropFolderScanLockRef.current = false;
          if (dropFolderScanQueuedRef.current) {
            dropFolderScanQueuedRef.current = false;
            setDropFolderScanRequest((request) => request + 1);
          }
        }
      })();
    } catch (error) {
      if (!isPickerCancelled(error)) {
        setNotice(`Could not scan existing music folder: ${errorMessage(error)}`);
      }
    }
  };

  const chooseDropFolder = async () => {
    try {
      isPickingSystemMediaRef.current = true;
      let directory: Directory;
      try {
        directory = await Directory.pickDirectoryAsync(dropFolderUri ?? undefined);
      } finally {
        isPickingSystemMediaRef.current = false;
      }
      await AsyncStorage.setItem(DROP_FOLDER_KEY, directory.uri);
      setDropFolderUri(directory.uri);
      setNotice('Music folder connected. New songs copied there will be added in the background.');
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
          requestDropFolderScan();
        },
        { debounce: 1_500 },
      );
    } catch {
      watcher = null;
    }
    const interval = setInterval(() => {
      requestDropFolderScan();
    }, 5 * 60_000);
    return () => {
      clearInterval(interval);
      watcher?.remove();
    };
  }, [dropFolderReady, dropFolderUri, isLoading, requestDropFolderScan]);

  useEffect(() => {
    if (Platform.OS === 'web' || isLoading || !dropFolderReady) return;
    if (Platform.OS === 'android' && !dropFolderUri) return;

    const isManualScan = manualDropFolderScanPendingRef.current;
    manualDropFolderScanPendingRef.current = false;
    if (isManualScan) {
      setDropFolderScanProgress({ phase: 'scanning', found: 0, processed: 0 });
    }

    let active = true;
    const scanDropFolder = async () => {
      if (dropFolderScanLockRef.current) {
        if (isManualScan) manualDropFolderScanPendingRef.current = true;
        dropFolderScanQueuedRef.current = true;
        return;
      }
      dropFolderScanLockRef.current = true;
      dropFolderScanQueuedRef.current = false;
      cancelMusicFolderScanRef.current = false;
      setIsScanningDropFolder(true);
      try {
        const root = Platform.OS === 'ios'
          ? new Directory(Paths.document)
          : dropFolderUri
            ? new Directory(dropFolderUri)
            : null;
        if (!root) return;

        const knownSourceUris = new Set(
          tracksRef.current.flatMap(
            (track) => [track.sourceUri, track.uri].filter(Boolean) as string[],
          ),
        );
        const ignoredSources = new Set(ignoredDropSourcesRef.current);
        let importedCount = 0;
        let failedCount = 0;
        let firstImportError = '';

        const { directoryScanFailures, firstDirectoryScanError } = await scanDirectoryInBatches({
          root,
          skipIosInternalFolders: true,
          shouldSkipUri: (uri) => {
            if (knownSourceUris.has(uri) || ignoredSources.has(uri)) return true;
            knownSourceUris.add(uri);
            return false;
          },
          shouldStop: () => !active || cancelMusicFolderScanRef.current,
          onFound: () => {
            if (isManualScan) {
              setDropFolderScanProgress((progress) =>
                progress ? { ...progress, found: progress.found + 1 } : progress,
              );
            }
          },
          onBatch: async (batch) => {
            const cleanup = {
              copiedFiles: [] as File[],
              savedWebFiles: [] as string[],
              createdWebUrls: [] as string[],
            };
            let reportedInBatch = 0;
            try {
              const result = await importAudioFiles(
                batch,
                'folder',
                cleanup,
                {
                  showNotice: false,
                  deferMetadata: true,
                  onProgress: () => {
                    reportedInBatch += 1;
                    if (active && isManualScan) {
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
              firstImportError ||= result.firstImportError;
            } catch (error) {
              failedCount += batch.length;
              firstImportError ||= errorMessage(error);
              for (const file of cleanup.copiedFiles) {
                if (!file.exists) continue;
                try {
                  file.delete();
                } catch (cleanupError) {
                  console.warn(`Could not clean up ${file.name}: ${errorMessage(cleanupError)}`);
                }
              }
            } finally {
              if (active && isManualScan) {
                const unreported = batch.length - reportedInBatch;
                setDropFolderScanProgress((progress) =>
                  progress
                    ? {
                        ...progress,
                        phase: 'scanning',
                        processed: progress.processed + Math.max(0, unreported),
                      }
                    : progress,
                );
              }
            }
          },
        });

        if (!active) return;
        const scanWarnings = formatDirectoryScanWarning(
          directoryScanFailures,
          firstDirectoryScanError,
        ).trim();

        if (active && cancelMusicFolderScanRef.current) {
          setNotice(
            `Folder scan stopped. ${importedCount} ${
              importedCount === 1 ? 'song was' : 'songs were'
            } added${
              failedCount > 0
                ? `; ${failedCount} could not be added${firstImportError ? ` (${firstImportError})` : ''}`
                : ''
            }.${scanWarnings ? ` ${scanWarnings}` : ''}`,
          );
        } else if (active && (importedCount > 0 || failedCount > 0)) {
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
              scanWarnings,
            ]
              .filter(Boolean)
              .join(' '),
          );
        } else if (active && (isManualScan || directoryScanFailures > 0)) {
          setNotice(
            `Folder scan complete. No new audio files were found.${scanWarnings ? ` ${scanWarnings}` : ''}`,
          );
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
        dropFolderScanLockRef.current = false;
        if (dropFolderScanQueuedRef.current) {
          dropFolderScanQueuedRef.current = false;
          setDropFolderScanRequest((request) => request + 1);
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
    importAudioFiles,
    isLoading,
    scanDirectoryInBatches,
  ]);

  const changeTrackArtwork = async (track: Track) => {
    try {
      isPickingSystemMediaRef.current = true;
      let result: DocumentPicker.DocumentPickerResult;
      try {
        result = await DocumentPicker.getDocumentAsync({
          type: 'image/*',
          multiple: false,
          copyToCacheDirectory: true,
        });
      } finally {
        isPickingSystemMediaRef.current = false;
      }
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
        await copySourceFileToDestination(asset.uri, destination);
        if (!destination.exists) throw new Error('The artwork file could not be saved.');
        customArtworkUri = destination.uri;
      }

      try {
        const updatedTracks = await updateLibrary((currentTracks) =>
          currentTracks.map((item) =>
            item.id === track.id
              ? { ...item, customArtworkUri }
              : item,
          ),
        );
        syncActiveTrackSnapshots(updatedTracks);
      } catch (error) {
        if (Platform.OS === 'web') await removeWebCustomArtwork(track.id);
        else if (customArtworkUri) {
          try {
            const newFile = new File(customArtworkUri);
            if (newFile.exists) newFile.delete();
          } catch {
            // Best-effort cleanup of failed artwork file.
          }
        }
        throw error;
      }
      if (Platform.OS === 'web' && track.customArtworkUri && track.customArtworkUri !== customArtworkUri) {
        revokeWebObjectUrl(track.customArtworkUri);
      } else if (Platform.OS !== 'web' && track.customArtworkUri) {
        try {
          const previousFile = new File(track.customArtworkUri);
          if (previousFile.exists && previousFile.uri !== customArtworkUri) previousFile.delete();
        } catch (cleanupError) {
          console.warn(`Could not delete replaced custom artwork: ${errorMessage(cleanupError)}`);
        }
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
        const updatedTracks = await updateLibrary((currentTracks) =>
          currentTracks.map((item) =>
            item.id === track.id
              ? { ...item, customArtworkUri: undefined }
              : item,
          ),
        );
        syncActiveTrackSnapshots(updatedTracks);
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
    const removeFromLibrary = (ignoreInDropFolder: boolean) => {
      void (async () => {
        let playlistCleanupWarning: string | null = null;
        let ignoreSaveWarning: string | null = null;
        try {
          const updatedTracks = await updateLibrary((currentTracks) =>
            currentTracks.filter((item) => item.id !== track.id),
          );
          if (ignoreInDropFolder && track.sourceUri) {
            try {
              const ignoredSources = [
                ...new Set([...ignoredDropSourcesRef.current, track.sourceUri]),
              ];
              await AsyncStorage.setItem(
                IGNORED_DROP_SOURCES_KEY,
                JSON.stringify(ignoredSources),
              );
              ignoredDropSourcesRef.current = ignoredSources;
              setIgnoredDropSources(ignoredSources);
            } catch (ignoreError) {
              ignoreSaveWarning =
                `Song removed, but could not save folder ignore setting: ${errorMessage(ignoreError)}`;
            }
          }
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
          if (currentTrackRef.current?.id === track.id) {
            clearCurrentPlayback(true);
          } else if (incomingTrackRef.current?.id === track.id) {
            cancelPendingCrossfade();
          }
          const nextQueue = playbackQueueRef.current.filter((item) => item.id !== track.id);
          playbackQueueRef.current = nextQueue;
          setPlaybackQueue(nextQueue);
          const retainedArtworkUris = new Set(
            updatedTracks.flatMap(
              (item) => [item.artworkUri, item.customArtworkUri].filter(Boolean) as string[],
            ),
          );
          try {
            if (Platform.OS === 'web') {
              await removeWebAudio(track.id);
              revokeWebObjectUrl(track.uri);
              if (track.artworkUri && !retainedArtworkUris.has(track.artworkUri)) {
                revokeWebObjectUrl(track.artworkUri);
              }
              if (track.customArtworkUri && !retainedArtworkUris.has(track.customArtworkUri)) {
                revokeWebObjectUrl(track.customArtworkUri);
              }
            } else {
              if (track.uri !== track.sourceUri) {
                const file = new File(track.uri);
                if (file.exists) file.delete();
              }
              if (track.artworkUri && !retainedArtworkUris.has(track.artworkUri)) {
                const artworkFile = new File(track.artworkUri);
                if (artworkFile.exists) artworkFile.delete();
              }
              if (track.customArtworkUri && !retainedArtworkUris.has(track.customArtworkUri)) {
                const customArtworkFile = new File(track.customArtworkUri);
                if (customArtworkFile.exists) customArtworkFile.delete();
              }
            }
          } catch (error) {
            setNotice(`Song removed, but its local file could not be deleted: ${errorMessage(error)}`);
            return;
          }
          setNotice(playlistCleanupWarning ?? ignoreSaveWarning ?? 'Song removed from your offline library.');
        } catch (error) {
          setNotice(`Could not remove this song: ${errorMessage(error)}`);
        }
      })();
    };

    if (Platform.OS === 'web') {
      if (globalThis.confirm(`${track.title} will be removed from WaveDeck.`)) {
        removeFromLibrary(Boolean(track.sourceUri && dropFolderUri));
      }
      return;
    }

    if (dropFolderUri && track.sourceUri) {
      Alert.alert(
        'Remove this song?',
        `${track.title} will be removed from WaveDeck. You can also ignore its folder file so automatic folder scans skip it.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove only', onPress: () => removeFromLibrary(false) },
          {
            text: 'Remove & ignore',
            style: 'destructive',
            onPress: () => removeFromLibrary(true),
          },
        ],
      );
      return;
    }

    Alert.alert('Remove this song?', `${track.title} will be removed from WaveDeck.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => removeFromLibrary(false) },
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
      const timestamp = parseLocalDayTimestamp(day);
      if (timestamp === null) continue;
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

  const exportLibraryBackup = async () => {
    const backup = {
      version: 1,
      exportedAt: Date.now(),
      tracks: tracksRef.current.map((track) => ({
        id: track.id,
        sourceUri: track.sourceUri,
        fileName: track.fileName,
        favorite: track.favorite === true,
        bookmarks: track.bookmarks ?? [],
        replayGainDb: track.replayGainDb,
        metadataOverrides: track.metadataOverrides,
        playCount: track.playCount ?? 0,
        listeningSeconds: track.listeningSeconds ?? 0,
        dailyListening: track.dailyListening ?? {},
        completedCount: track.completedCount ?? 0,
        skippedCount: track.skippedCount ?? 0,
        firstPlayedAt: track.firstPlayedAt,
        lastPlayedAt: track.lastPlayedAt,
      })),
      playlists: playlistsRef.current
        .filter((playlist) => !playlist.generatedByAi)
        .map((playlist) => ({
          id: playlist.id,
          name: playlist.name,
          trackIds: playlist.trackIds,
          createdAt: playlist.createdAt,
          updatedAt: playlist.updatedAt,
        })),
      customEqPresets,
    };
    const content = JSON.stringify(backup, null, 2);
    try {
      if (Platform.OS === 'web') {
        const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'wavedeck-library-backup.json';
        anchor.click();
        URL.revokeObjectURL(url);
      } else {
        const file = new File(Paths.cache, 'wavedeck-library-backup.json');
        file.create({ overwrite: true, intermediates: true });
        await file.write(content);
        await File.preview(file);
      }
      setNotice('Library metadata & playlists backup exported.');
    } catch (error) {
      setNotice(`Could not export library backup: ${errorMessage(error)}`);
    }
  };

  const importLibraryBackup = async () => {
    try {
      isPickingSystemMediaRef.current = true;
      let result: DocumentPicker.DocumentPickerResult;
      try {
        result = await DocumentPicker.getDocumentAsync({
          type: ['application/json', '*/*'],
          multiple: false,
          copyToCacheDirectory: true,
        });
      } finally {
        isPickingSystemMediaRef.current = false;
      }
      if (result.canceled || result.assets.length === 0) return;
      const asset = result.assets[0];
      const text =
        Platform.OS === 'web' && asset.file
          ? await asset.file.text()
          : await new File(asset.uri).text();
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== 1) {
        setNotice('Selected file is not a valid WaveDeck library backup.');
        return;
      }
      const backup = parsed as {
        tracks?: unknown[];
        playlists?: unknown[];
        customEqPresets?: unknown[];
      };

      const backedTracks = Array.isArray(backup.tracks) ? backup.tracks : [];
      let matchedTracksCount = 0;
      const remappedTrackId = new Map<string, string>();
      const updatedTracks = await updateLibrary((currentTracks) => {
        const byId = new Map(currentTracks.map((track) => [track.id, track]));
        const bySourceUri = new Map<string, Track>();
        const byFileName = new Map<string, Track>();
        for (const track of currentTracks) {
          if (track.sourceUri) bySourceUri.set(track.sourceUri, track);
          byFileName.set(track.fileName.toLocaleLowerCase(), track);
        }
        const updatesById = new Map<string, Track>();
        for (const rawEntry of backedTracks) {
          if (typeof rawEntry !== 'object' || rawEntry === null) continue;
          const entry = rawEntry as Record<string, unknown>;
          const backedId = typeof entry.id === 'string' ? entry.id : '';
          const backedSource = typeof entry.sourceUri === 'string' ? entry.sourceUri : '';
          const backedFile = typeof entry.fileName === 'string' ? entry.fileName.toLocaleLowerCase() : '';
          const target =
            (backedId && byId.get(backedId)) ||
            (backedSource && bySourceUri.get(backedSource)) ||
            (backedFile && byFileName.get(backedFile));
          if (!target) continue;
          matchedTracksCount += 1;
          if (backedId) remappedTrackId.set(backedId, target.id);
          const backedBookmarks = Array.isArray(entry.bookmarks)
            ? entry.bookmarks.filter(isTrackBookmark)
            : [];
          const existingBookmarks = target.bookmarks ?? [];
          const mergedBookmarks = [...existingBookmarks];
          for (const bm of backedBookmarks) {
            if (
              !mergedBookmarks.some(
                (existing) =>
                  existing.id === bm.id ||
                  Math.abs(existing.position - bm.position) < 0.5,
              )
            ) {
              mergedBookmarks.push(bm);
            }
          }
          mergedBookmarks.sort((first, second) => first.position - second.position);
          const mergedDailyListening: Record<string, number> = {
            ...(target.dailyListening ?? {}),
          };
          if (typeof entry.dailyListening === 'object' && entry.dailyListening !== null) {
            for (const [day, seconds] of Object.entries(
              entry.dailyListening as Record<string, unknown>,
            )) {
              if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0) {
                mergedDailyListening[day] = Math.max(
                  mergedDailyListening[day] ?? 0,
                  seconds,
                );
              }
            }
          }
          const overrides = sanitizeMetadataOverrides(entry.metadataOverrides);
          const finiteNonNeg = (value: unknown) =>
            typeof value === 'number' && Number.isFinite(value) && value >= 0
              ? value
              : undefined;
          const backedFirstPlayed = finiteNonNeg(entry.firstPlayedAt);
          const backedLastPlayed = finiteNonNeg(entry.lastPlayedAt);
          updatesById.set(target.id, {
            ...target,
            favorite: typeof entry.favorite === 'boolean' ? entry.favorite : target.favorite,
            bookmarks: mergedBookmarks.length > 0 ? mergedBookmarks : undefined,
            replayGainDb:
              typeof entry.replayGainDb === 'number' &&
              Number.isFinite(entry.replayGainDb) &&
              entry.replayGainDb >= -30 &&
              entry.replayGainDb <= 24
                ? entry.replayGainDb
                : target.replayGainDb,
            metadataOverrides: overrides ?? target.metadataOverrides,
            title: overrides?.title?.trim() || target.title,
            artist: overrides?.artist?.trim() || target.artist,
            album: overrides?.album ?? target.album,
            albumArtist: overrides?.albumArtist ?? target.albumArtist,
            composer: overrides?.composer ?? target.composer,
            genre: overrides?.genre ?? target.genre,
            year: overrides?.year ?? target.year,
            bpm: overrides?.bpm ?? target.bpm,
            trackNumber: overrides?.trackNumber ?? target.trackNumber,
            discNumber: overrides?.discNumber ?? target.discNumber,
            comments: overrides?.comments ?? target.comments,
            playCount: Math.max(
              target.playCount ?? 0,
              finiteNonNeg(entry.playCount) ?? 0,
            ),
            listeningSeconds: Math.max(
              target.listeningSeconds ?? 0,
              finiteNonNeg(entry.listeningSeconds) ?? 0,
            ),
            completedCount: Math.max(
              target.completedCount ?? 0,
              finiteNonNeg(entry.completedCount) ?? 0,
            ),
            skippedCount: Math.max(
              target.skippedCount ?? 0,
              finiteNonNeg(entry.skippedCount) ?? 0,
            ),
            dailyListening:
              Object.keys(mergedDailyListening).length > 0
                ? mergedDailyListening
                : undefined,
            firstPlayedAt:
              target.firstPlayedAt !== undefined && backedFirstPlayed !== undefined
                ? Math.min(target.firstPlayedAt, backedFirstPlayed)
                : target.firstPlayedAt ?? backedFirstPlayed,
            lastPlayedAt:
              target.lastPlayedAt !== undefined && backedLastPlayed !== undefined
                ? Math.max(target.lastPlayedAt, backedLastPlayed)
                : target.lastPlayedAt ?? backedLastPlayed,
          });
        }
        return currentTracks.map((track) => updatesById.get(track.id) ?? track);
      });
      syncActiveTrackSnapshots(updatedTracks);
      const availableTrackIds = new Set(updatedTracks.map((track) => track.id));

      let restoredPlaylistsCount = 0;
      if (Array.isArray(backup.playlists)) {
        await updatePlaylists((currentPlaylists) => {
          const existingNames = new Set(
            currentPlaylists.map((playlist) => playlist.name.toLocaleLowerCase()),
          );
          const additions: Playlist[] = [];
          for (const rawPlaylist of backup.playlists ?? []) {
            if (!isPlaylist(rawPlaylist)) continue;
            const mappedIds = rawPlaylist.trackIds
              .map((id) => remappedTrackId.get(id) ?? id)
              .filter((id) => availableTrackIds.has(id));
            if (existingNames.has(rawPlaylist.name.toLocaleLowerCase())) continue;
            existingNames.add(rawPlaylist.name.toLocaleLowerCase());
            additions.push({
              ...rawPlaylist,
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              trackIds: mappedIds,
              generatedByAi: false,
            });
            restoredPlaylistsCount += 1;
          }
          return additions.length > 0 ? [...currentPlaylists, ...additions] : currentPlaylists;
        });
      }

      if (Array.isArray(backup.customEqPresets)) {
        const validEq = backup.customEqPresets.filter((item): item is CustomEqualizerPreset => {
          if (typeof item !== 'object' || item === null) return false;
          const candidate = item as Partial<CustomEqualizerPreset>;
          return (
            typeof candidate.id === 'string' &&
            typeof candidate.name === 'string' &&
            Array.isArray(candidate.bands) &&
            candidate.bands.length === EQUALIZER_BANDS.length &&
            candidate.bands.every((b) => typeof b === 'number' && Number.isFinite(b) && b >= -12 && b <= 12) &&
            (candidate.routeName === undefined || typeof candidate.routeName === 'string')
          );
        });
        if (validEq.length > 0) {
          setCustomEqPresets((current) => {
            const seen = new Set(current.map((p) => p.name.toLocaleLowerCase()));
            const merged = [...current];
            for (const preset of validEq) {
              if (!seen.has(preset.name.toLocaleLowerCase())) {
                seen.add(preset.name.toLocaleLowerCase());
                merged.push(preset);
              }
            }
            return merged;
          });
        }
      }

      setNotice(
        `Backup restored: updated ${matchedTracksCount} tracks and added ${restoredPlaylistsCount} playlists.`,
      );
    } catch (error) {
      if (!isPickerCancelled(error)) {
        setNotice(`Could not restore library backup: ${errorMessage(error)}`);
      }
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
      isPickingSystemMediaRef.current = true;
      let result: DocumentPicker.DocumentPickerResult;
      try {
        result = await DocumentPicker.getDocumentAsync({
          type: ['audio/x-mpegurl', 'application/vnd.apple.mpegurl', 'text/plain', '*/*'],
          multiple: false,
          copyToCacheDirectory: true,
        });
      } finally {
        isPickingSystemMediaRef.current = false;
      }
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
      const rawLines = content.split(/\r?\n/).map((line) => line.trim());
      const entries: { uri: string; extinfTitle?: string }[] = [];
      let pendingExtinfTitle: string | undefined;
      for (const rawLine of rawLines) {
        if (!rawLine) continue;
        if (rawLine.startsWith('#EXTINF:')) {
          const commaIndex = rawLine.indexOf(',');
          pendingExtinfTitle = commaIndex >= 0
            ? rawLine.slice(commaIndex + 1).trim() || undefined
            : undefined;
          continue;
        }
        if (rawLine.startsWith('#')) continue;
        entries.push({ uri: rawLine, extinfTitle: pendingExtinfTitle });
        pendingExtinfTitle = undefined;
      }
      const matchedIds: string[] = [];
      const missing: string[] = [];
      const ambiguous: string[] = [];
      const duplicates: string[] = [];
      const unsupported: string[] = [];
      for (const entry of entries) {
        const result = matchM3uLibraryEntryDetailed(
          entry.uri,
          tracksRef.current,
          entry.extinfTitle,
        );
        if (result.track) {
          if (matchedIds.includes(result.track.id)) {
            duplicates.push(entry.uri);
          } else if (result.track.unavailable === true) {
            unsupported.push(entry.uri);
          } else {
            matchedIds.push(result.track.id);
          }
        } else if (result.matchType === 'ambiguous') {
          ambiguous.push(entry.uri);
        } else {
          missing.push(entry.uri);
        }
      }
      if (matchedIds.length === 0) {
        setNotice(
          `No library tracks matched this playlist.${missing.length ? ` ${missing.length} missing.` : ''}${
            ambiguous.length
              ? ` ${ambiguous.length} ambiguous filename match${ambiguous.length === 1 ? '' : 'es'} skipped (use JSON Library Backup for exact matches).`
              : ''
          }`,
        );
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
        `Imported ${matchedIds.length} track${matchedIds.length === 1 ? '' : 's'}${missing.length ? `; ${missing.length} missing` : ''}${ambiguous.length ? `; ${ambiguous.length} ambiguous skipped` : ''}${duplicates.length ? `; ${duplicates.length} duplicate` : ''}${unsupported.length ? `; ${unsupported.length} unavailable/unsupported` : ''}.`,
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
    const groupKey = group.map((track) => track.id).join('|');
    if (resolvingDuplicateKeysRef.current.has(groupKey)) return;
    const nextResolving = new Set(resolvingDuplicateKeysRef.current);
    nextResolving.add(groupKey);
    resolvingDuplicateKeysRef.current = nextResolving;
    setResolvingDuplicateGroupKeys(nextResolving);
    void (async () => {
      try {
        const duplicateIds = new Set(
          group.filter((track) => track.id !== keeper.id).map((track) => track.id),
        );
        if (duplicateIds.size === 0) return;
        const duplicates = group.filter((track) => duplicateIds.has(track.id));
        const mergedStatistics = reviewHelpers.mergeDuplicateStatistics(
          keeper,
          duplicates,
        ) as {
          playCount: number;
          listeningSeconds: number;
          completedCount: number;
          skippedCount: number;
          firstPlayedAt?: number;
          lastPlayedAt?: number;
          dailyListening: Record<string, number>;
        };
        const mergedFavorite =
          keeper.favorite === true || duplicates.some((duplicate) => duplicate.favorite === true);
        const mergedBookmarks = [...(keeper.bookmarks ?? [])];
        for (const duplicate of duplicates) {
          for (const bookmark of duplicate.bookmarks ?? []) {
            if (
              !mergedBookmarks.some(
                (existing) =>
                  existing.id === bookmark.id ||
                  Math.abs(existing.position - bookmark.position) < 0.5,
              )
            ) {
              mergedBookmarks.push(bookmark);
            }
          }
        }
        mergedBookmarks.sort((first, second) => first.position - second.position);
        const updatedTracks = await updateLibrary((currentTracks) =>
          currentTracks
            .map((track) => {
              if (track.id !== keeper.id) return track;
              return {
                ...track,
                ...mergedStatistics,
                ...(mergedFavorite ? { favorite: true } : {}),
                ...(mergedBookmarks.length > 0 ? { bookmarks: mergedBookmarks } : {}),
              };
            })
            .filter((track) => !duplicateIds.has(track.id)),
        );
        syncActiveTrackSnapshots(updatedTracks);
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
        const updatedKeeper =
          updatedTracks.find((track) => track.id === keeper.id) ?? keeper;
        const nextQueue = playbackQueueRef.current
          .map((track) => (duplicateIds.has(track.id) ? updatedKeeper : track))
          .filter((track, index, queue) =>
            queue.findIndex((item) => item.id === track.id) === index
          );
        setPlaybackQueueSynced(nextQueue);
        if (incomingTrackRef.current && duplicateIds.has(incomingTrackRef.current.id)) {
          cancelPendingCrossfade();
        }
        if (currentTrackRef.current && duplicateIds.has(currentTrackRef.current.id)) {
          const keeperFromQueue = nextQueue.find((track) => track.id === keeper.id);
          if (keeperFromQueue) {
            if (playbackPlayingRef.current) {
              restoredPositionRef.current = playbackCurrentTimeRef.current;
              restorePlayOnLoadRef.current = true;
              playTrack(keeperFromQueue, nextQueue, { preserveRestore: true });
            } else {
              setCurrentTrack(keeperFromQueue);
              currentTrackIdRef.current = keeperFromQueue.id;
              currentTrackRef.current = keeperFromQueue;
              const restoredPosition = reviewHelpers.boundedRestoredPosition(
                playbackCurrentTimeRef.current,
                keeperFromQueue.duration,
              );
              restoredPositionRef.current = restoredPosition;
              restorePlayOnLoadRef.current = false;
              playbackCurrentTimeRef.current = restoredPosition;
              playbackDurationRef.current = keeperFromQueue.duration ?? 0;
              playbackPlayingRef.current = false;
              setPlayback({
                currentTime: restoredPosition,
                duration: keeperFromQueue.duration ?? 0,
                playing: false,
              });
            }
          } else {
            clearCurrentPlayback(false);
          }
        }
        const retainedArtworkUris = new Set(
          updatedTracks.flatMap(
            (item) => [item.artworkUri, item.customArtworkUri].filter(Boolean) as string[],
          ),
        );
        const deleteDuplicateFile = (uri: string | undefined) => {
          if (!uri || retainedArtworkUris.has(uri)) return;
          try {
            const file = new File(uri);
            if (file.exists) file.delete();
          } catch (cleanupError) {
            console.warn(`Could not delete duplicate file: ${errorMessage(cleanupError)}`);
          }
        };
        for (const duplicate of duplicates) {
          if (Platform.OS === 'web') {
            if (duplicate.uri) revokeWebObjectUrl(duplicate.uri);
            if (duplicate.artworkUri && !retainedArtworkUris.has(duplicate.artworkUri)) {
              revokeWebObjectUrl(duplicate.artworkUri);
            }
            if (duplicate.customArtworkUri && !retainedArtworkUris.has(duplicate.customArtworkUri)) {
              revokeWebObjectUrl(duplicate.customArtworkUri);
            }
            await removeWebAudio(duplicate.id);
          } else {
            if (duplicate.uri !== duplicate.sourceUri && !updatedTracks.some((item) => item.uri === duplicate.uri)) {
              try {
                const file = new File(duplicate.uri);
                if (file.exists) file.delete();
              } catch (cleanupError) {
                console.warn(`Could not delete duplicate file: ${errorMessage(cleanupError)}`);
              }
            }
            deleteDuplicateFile(duplicate.artworkUri);
            deleteDuplicateFile(duplicate.customArtworkUri);
          }
        }
        setDuplicateReviewGroups((groups) =>
          groups.filter((item) => item.map((track) => track.id).join('|') !== groupKey),
        );
        setNotice(`Kept “${keeper.title}” and removed duplicate entries.`);
      } catch (error: unknown) {
        setNotice(`Could not resolve duplicate group: ${errorMessage(error)}`);
      } finally {
        const remaining = new Set(resolvingDuplicateKeysRef.current);
        remaining.delete(groupKey);
        resolvingDuplicateKeysRef.current = remaining;
        setResolvingDuplicateGroupKeys(remaining);
      }
    })();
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
      const updatedTracks = await updateLibrary((currentTracks) =>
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
      syncActiveTrackSnapshots(updatedTracks);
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
        {!unavailable && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              item.favorite
                ? `Remove ${item.title} from favorites`
                : `Add ${item.title} to favorites`
            }
            accessibilityState={{ selected: item.favorite === true }}
            onPress={() => toggleTrackFavorite(item)}
            hitSlop={8}
            style={styles.trackFavoriteButton}
          >
            <Text
              style={[
                styles.trackFavoriteGlyph,
                item.favorite && { color: COLORS.accent },
              ]}
            >
              {item.favorite ? '♥' : '♡'}
            </Text>
          </Pressable>
        )}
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
    <LibraryHeader
      browseMode={browseMode}
      selectedGroupTitle={selectedGroup?.title}
      selectedPlaylistName={selectedPlaylist?.name}
      activeModeLabel={activeModeLabel}
      listingPlaylists={listingPlaylists}
      listingGroups={listingGroups}
      tracksExist={tracks.length > 0}
      playlistsExist={playlists.length > 0}
      currentCount={currentCount}
      fixedHistoryView={fixedHistoryView}
      sortOptions={sortOptionsForView}
      sortMode={sortMode}
      sortDirection={sortDirection}
      search={search}
      advancedFilter={advancedFilter}
      playlistsReady={playlistsReady}
      sortedTracksEmpty={sortedTracks.length === 0}
      notice={notice}
      colors={{ muted: COLORS.muted, accent: COLORS.accent }}
      isLight={isLightTheme}
      styles={styles}
      onBack={() => {
        setSelectedGroup(null);
        setSelectedPlaylistId(null);
      }}
      onOpenPlaylistEditor={() => openPlaylistEditor()}
      onShuffle={() => startShuffle(sortedTracks)}
      onSortModeChange={setSortMode}
      onSortDirectionChange={() =>
        setSortDirection((direction) =>
          direction === 'ascending' ? 'descending' : 'ascending',
        )
      }
      onSearchChange={setSearch}
      onAdvancedFilterChange={setAdvancedFilter}
      onClearNotice={() => setNotice('')}
    />
  );

  const currentLrcLines = useMemo(
    () => parseLrcLyrics(currentTrack?.lyrics ?? currentTrack?.metadata?.Lyrics ?? ''),
    [currentTrack?.lyrics, currentTrack?.metadata?.Lyrics],
  );
  const activeLrcIndex = useMemo(
    () => findActiveLrcIndex(currentLrcLines, playback.currentTime),
    [currentLrcLines, playback.currentTime],
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar style={isLightTheme ? 'dark' : 'light'} />
      {currentTrack && (
        <AudioHost
          track={currentTrack}
          incomingTrack={incomingTrack}
          activeSlot={activeAudioSlot}
          audioContext={audioContext}
          isRepeating={isRepeating}
          playbackSpeed={playbackSpeed}
          gaplessPlayback={gaplessPlayback}
          refA={audioRefA}
          refB={audioRefB}
          onEnded={onAudioEnded}
          onError={onAudioError}
          onLoad={onAudioLoad}
          onPause={onAudioPause}
          onPlay={onAudioPlay}
          onStatus={onAudioStatus}
          style={styles.audioHost}
        />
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
            bottomInset={
              isTvDevice
                ? Math.max(insets.bottom, 20)
                : (currentTrack ? 196 : 128) + insets.bottom
            }
            settings={iptvSettings}
            onSettingsChange={updateIptvSettings}
            theme={theme}
            sleepTimerRemainingMinutes={sleepTimerRemainingMinutes}
            sleepTimerPauseVersion={iptvSleepPauseVersion}
            onOpenSleepTimer={() => setIsSleepTimerOpen(true)}
            onOpenSettings={
              isTvDevice
                ? () => {
                    setIsIptvTab(false);
                    setIsSettingsOpen(true);
                  }
                : undefined
            }
            onActivateTab={() => {
              setIsIptvTab(true);
              setIsSettingsOpen(false);
            }}
          />
        </View>
      )}
      {(!isTvDevice || isSettingsOpen) && (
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
              {
                paddingBottom: isTvDevice
                  ? Math.max(insets.bottom, 24)
                  : (currentTrack ? 196 : 128) + insets.bottom,
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.topBar,
                (Platform.OS === 'ios' || isTvDevice) && styles.settingsTopBar,
              ]}
            >
              {(Platform.OS === 'ios' || isTvDevice) && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isTvDevice ? 'Back to IPTV' : 'Back to library'}
                  hasTVPreferredFocus={isTvDevice}
                  onPress={() => {
                    setIsSettingsOpen(false);
                    if (isTvDevice) setIsIptvTab(true);
                  }}
                  style={styles.screenBackButton}
                >
                  <Text style={styles.screenBackText}>
                    {isTvDevice ? '‹ BACK TO IPTV' : '‹ BACK'}
                  </Text>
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
                  <Text style={styles.settingTitle}>ReplayGain loudness</Text>
                  <Text style={styles.settingDescription}>Normalize volume using embedded ReplayGain tags.</Text>
                </View>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="ReplayGain loudness normalization"
                  accessibilityState={{ checked: replayGainEnabled }}
                  onPress={() => setReplayGainEnabled((value) => !value)}
                  style={[styles.settingSwitch, { backgroundColor: replayGainEnabled ? COLORS.accent : COLORS.controlBorder }]}
                >
                  <View style={[styles.settingSwitchKnob, { alignSelf: replayGainEnabled ? 'flex-end' : 'flex-start', backgroundColor: replayGainEnabled ? COLORS.ink : COLORS.primaryText }]} />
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
                accessibilityLabel="Export library backup"
                onPress={() => void exportLibraryBackup()}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>Export library backup (JSON)</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Restore library backup"
                onPress={() => void importLibraryBackup()}
                style={({ pressed }) => [styles.addMenuOption, pressed && styles.buttonPressed]}
              >
                <Text style={styles.addMenuOptionText}>Restore library backup (JSON)</Text>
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
              {notice.length > 0 && (
                <Text accessibilityRole="alert" style={styles.addMenuStatus}>
                  {notice}
                </Text>
              )}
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
              {isImporting && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop music import"
                  onPress={cancelMusicImport}
                  style={({ pressed }) => [
                    styles.addMenuOption,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <View style={styles.scanButtonContent}>
                    <ActivityIndicator size="small" color={COLORS.accent} />
                    <Text style={styles.addMenuOptionText}>
                      Stop {importProgress?.label.toLowerCase() ?? 'import'}
                      {importProgress
                        ? importProgress.total !== null
                          ? ` · ${importProgress.processed} of ${importProgress.total}`
                          : ` · ${importProgress.processed} added`
                        : ''}
                    </Text>
                  </View>
                </Pressable>
              )}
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
              {isScanningDropFolder && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop music folder scan"
                  onPress={cancelMusicFolderScan}
                  style={({ pressed }) => [
                    styles.addMenuOption,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <View style={styles.scanButtonContent}>
                    <ActivityIndicator size="small" color={COLORS.accent} />
                    <Text style={styles.addMenuOptionText}>
                      Stop scanning
                      {dropFolderScanProgress
                        ? ` · ${dropFolderScanProgress.found} found`
                        : ''}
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
                          disabled: isImporting || isScanningDropFolder || isLoading,
                        }}
                        disabled={isImporting || isScanningDropFolder || isLoading}
                        onPress={() => {
                          manualDropFolderScanPendingRef.current = true;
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
                          (isImporting || isScanningDropFolder || isLoading) &&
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
                      {ignoredDropSources.length > 0 && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Reset ${ignoredDropSources.length} ignored folder songs`}
                          disabled={isImporting || isScanningDropFolder || isLoading}
                          onPress={() => {
                            void AsyncStorage.removeItem(IGNORED_DROP_SOURCES_KEY)
                              .then(() => {
                                ignoredDropSourcesRef.current = [];
                                setIgnoredDropSources([]);
                                setNotice(
                                  'Cleared ignored drop-folder tracks. Scan folder now to re-import removed files.',
                                );
                              })
                              .catch((error: unknown) => {
                                setNotice(
                                  `Could not clear ignored folder tracks: ${errorMessage(error)}`,
                                );
                              });
                          }}
                          style={({ pressed }) => [
                            styles.addMenuOption,
                            pressed && styles.buttonPressed,
                            (isImporting || isScanningDropFolder || isLoading) &&
                              styles.buttonDisabled,
                          ]}
                        >
                          <Text style={styles.addMenuOptionText}>
                            Reset {ignoredDropSources.length} ignored folder{' '}
                            {ignoredDropSources.length === 1 ? 'song' : 'songs'}
                          </Text>
                        </Pressable>
                      )}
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
      )}

      {!isTvDevice && (
      <BottomDock
        bottomInset={insets.bottom}
        currentTrack={currentTrack}
        playback={playback}
        isLight={isLightTheme}
        colors={{
          ink: COLORS.ink,
          accent: COLORS.accent,
          secondaryText: COLORS.secondaryText,
          dockText: COLORS.dockText,
          dockSelectedText: COLORS.dockSelectedText,
        }}
        styles={styles}
        blurTarget={libraryBlurTarget}
        browseMenuOpen={isBrowseMenuOpen}
        browseModes={BROWSE_MENU_MODES}
        browseMode={browseMode}
        activeBrowseMode={activeBrowseMode}
        isIptvTab={isIptvTab}
        isSettingsOpen={isSettingsOpen}
        onOpenPlayer={openPlayer}
        onSeek={seekTo}
        onPrevious={(event) => {
          event.stopPropagation();
          if (seekHoldActiveRef.current) {
            seekHoldActiveRef.current = false;
            return;
          }
          moveTrack(-1);
        }}
        onPreviousPressIn={(event) => {
          event.stopPropagation();
          seekHoldActiveRef.current = false;
        }}
        onPreviousLongPress={(event) => {
          event.stopPropagation();
          startSeeking(-1);
        }}
        onPreviousPressOut={stopSeeking}
        onTogglePlayback={(event) => {
          event.stopPropagation();
          togglePlayback();
        }}
        onStopPlayback={(event) => {
          event.stopPropagation();
          stopPlayback();
        }}
        onNext={(event) => {
          event.stopPropagation();
          if (seekHoldActiveRef.current) {
            seekHoldActiveRef.current = false;
            return;
          }
          moveTrack(1);
        }}
        onNextPressIn={(event) => {
          event.stopPropagation();
          seekHoldActiveRef.current = false;
        }}
        onNextLongPress={(event) => {
          event.stopPropagation();
          startSeeking(1);
        }}
        onNextPressOut={stopSeeking}
        onSelectBrowseMode={(mode) => {
          setBrowseMode(mode);
          setSelectedGroup(null);
          setSelectedPlaylistId(null);
          setIsBrowseMenuOpen(false);
          setIsSettingsOpen(false);
        }}
        onOpenPlaylists={() => {
          setIsIptvTab(false);
          setIsBrowseMenuOpen(false);
          setIsSettingsOpen(false);
          setBrowseMode('playlists');
          setSelectedGroup(null);
          setSelectedPlaylistId(null);
        }}
        onOpenSettings={() => {
          setIsIptvTab(false);
          setIsBrowseMenuOpen(false);
          setIsSettingsOpen(true);
        }}
        onOpenIptv={() => {
          setIsIptvTab(true);
          setHasVisitedIptvTab(true);
          setIsBrowseMenuOpen(false);
          setIsSettingsOpen(false);
        }}
        onToggleBrowseMenu={() => {
          setIsIptvTab(false);
          setIsBrowseMenuOpen((isOpen) => isIptvTab ? false : !isOpen);
        }}
      />
      )}

      <NowPlayingSheet
        visible={isPlayerOpen}
        track={currentTrack}
        theme={theme}
        isLight={isLightTheme}
        colors={{ accent: COLORS.accent, border: COLORS.border }}
        styles={styles}
        artworkSize={playerArtworkSize}
        playerTheme={playerTheme}
        playback={playback}
        playbackSpeed={playbackSpeed}
        playerVolume={playerVolume}
        isShuffling={isShuffling}
        isRepeating={isRepeating}
        isRepeatAll={isRepeatAll}
        sleepTimerEndsAt={sleepTimerEndsAt}
        sleepTimerRemainingMinutes={sleepTimerRemainingMinutes}
        playbackQueueLength={playbackQueue.length}
        equalizerLoaded={equalizerLoaded}
        onClose={() => setIsPlayerOpen(false)}
        onOpenSleepTimer={() => setIsSleepTimerOpen(true)}
        onOpenQueue={() => {
          setIsAddingQueueTracks(false);
          setIsQueueOpen(true);
        }}
        onOpenEqualizer={() => {
          if (Platform.OS === 'web') {
            setNotice('Equalizer processing is available in the iOS and Android apps.');
          } else {
            setIsEqualizerOpen(true);
          }
        }}
        onSeek={seekTo}
        onVolumeChange={changeVolume}
        onPlaybackSpeedChange={setPlaybackSpeed}
        onToggleShuffle={toggleShuffle}
        onPrevious={() => {
          if (seekHoldActiveRef.current) {
            seekHoldActiveRef.current = false;
            return;
          }
          moveTrack(-1);
        }}
        onPreviousPressIn={() => {
          seekHoldActiveRef.current = false;
        }}
        onPreviousLongPress={() => startSeeking(-1)}
        onNext={() => {
          if (seekHoldActiveRef.current) {
            seekHoldActiveRef.current = false;
            return;
          }
          moveTrack(1);
        }}
        onNextPressIn={() => {
          seekHoldActiveRef.current = false;
        }}
        onNextLongPress={() => startSeeking(1)}
        onPressOut={stopSeeking}
        onTogglePlayback={togglePlayback}
        onStopPlayback={stopPlayback}
        onRepeatChange={() => {
          if (!isRepeating && !isRepeatAll) {
            cancelPendingCrossfade();
            stopAfterCurrentTrackRef.current = false;
            setStopAfterCurrentTrack(false);
            setIsRepeating(true);
          } else if (isRepeating) {
            setIsRepeating(false);
            setIsRepeatAll(true);
          } else {
            setIsRepeatAll(false);
          }
        }}
        onToggleFavorite={() => {
          if (currentTrack) toggleTrackFavorite(currentTrack);
        }}
        abLoop={{
          a: abLoop.a,
          b: abLoop.b,
          active:
            normalizeAbLoopBounds(abLoop.a, abLoop.b, playback.duration) !== null,
        }}
        onSetLoopA={() => {
          const nextA = Math.max(0, playback.currentTime);
          setAbLoop((prev) => ({
            a: nextA,
            b: prev.b !== null && prev.b - nextA >= 0.5 ? prev.b : null,
          }));
        }}
        onSetLoopB={() => {
          const nextB = Math.max(0, playback.currentTime);
          const effectiveA = abLoop.a ?? 0;
          if (nextB - effectiveA < 0.5) {
            setNotice('Loop end must be at least 0.5 seconds after loop start.');
            return;
          }
          setAbLoop({ a: effectiveA, b: nextB });
        }}
        onClearAbLoop={() => setAbLoop({ a: null, b: null })}
        onAddBookmark={(label) => {
          if (currentTrack) addTrackBookmark(currentTrack, playback.currentTime, label);
        }}
        onDeleteBookmark={(bookmarkId) => {
          if (currentTrack) deleteTrackBookmark(currentTrack, bookmarkId);
        }}
        lrcLines={currentLrcLines}
        activeLrcIndex={activeLrcIndex}
      />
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
              {duplicateReviewGroups.map((group) => {
                const groupKey = group.map((track) => track.id).join('|');
                const isResolving = resolvingDuplicateGroupKeys.has(groupKey);
                return (
                  <View key={groupKey} style={styles.trackCard}>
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
                          accessibilityState={{ disabled: isResolving }}
                          disabled={isResolving}
                          onPress={() => keepDuplicateTrack(track, group)}
                          style={isResolving ? [styles.trackOption, { opacity: 0.5 }] : styles.trackOption}
                        >
                          <Text style={styles.trackOptionText}>KEEP</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                );
              })}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
      <QueueSheet
        visible={isQueueOpen}
        tracks={tracks}
        playbackQueue={playbackQueue}
        currentTrack={currentTrack}
        isAddingQueueTracks={isAddingQueueTracks}
        draggingQueueTrackId={draggingQueueTrackId}
        queueRowOffsets={queueRowOffsets}
        styles={styles}
        onClose={() => setIsQueueOpen(false)}
        onToggleAdding={() => setIsAddingQueueTracks((value) => !value)}
        onClear={() => {
          flushPendingListeningSeconds();
          clearCurrentPlayback(true);
          setPlaybackQueueSynced([]);
          setIsPlayerOpen(false);
          persistPlaybackSession();
          setNotice('Playback queue cleared.');
        }}
        onAddTrack={(track) => addTracksToQueue([track], track.title)}
        onMoveTrack={moveQueueTrack}
        onDragStateChange={setDraggingQueueTrackId}
        onRemoveTrack={removeQueueTrack}
        onSaveAsPlaylist={() => void saveQueueAsPlaylist()}
      />
      <TrackOptionsSheet
        track={trackOptionsTrack}
        playlistsReady={playlistsReady}
        styles={styles}
        onClose={() => setTrackOptionsTrack(null)}
        onRestore={() => {
          setTrackOptionsTrack(null);
          void scanExistingMusicFolder();
        }}
        onAddToQueue={() => {
          if (trackOptionsTrack) addTracksToQueue([trackOptionsTrack], trackOptionsTrack.title);
          setTrackOptionsTrack(null);
        }}
        onPlayNext={() => {
          if (trackOptionsTrack) playTrackNext(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onToggleFavorite={() => {
          if (trackOptionsTrack) toggleTrackFavorite(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onOpenBookmarks={() => {
          if (trackOptionsTrack) {
            if (currentTrack?.id !== trackOptionsTrack.id) {
              playTrack(trackOptionsTrack);
            }
            setIsPlayerOpen(true);
          }
          setTrackOptionsTrack(null);
        }}
        onManagePlaylists={() => {
          if (trackOptionsTrack) setPlaylistTrack(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onEditMetadata={() => {
          if (trackOptionsTrack) openMetadataEditor(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onViewDetails={() => {
          if (trackOptionsTrack) setDetailsTrack(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onChangeArtwork={() => {
          if (trackOptionsTrack) void changeTrackArtwork(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onClearArtwork={() => {
          if (trackOptionsTrack) void clearTrackArtwork(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
        onRemove={() => {
          if (trackOptionsTrack) removeTrack(trackOptionsTrack);
          setTrackOptionsTrack(null);
        }}
      />
      <TrackDetailsSheet
        track={detailsTrack}
        styles={styles}
        formatMetadataValue={compareMetadataValues}
        onClose={() => setDetailsTrack(null)}
      />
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
      <SleepTimerSheet
        visible={isSleepTimerOpen}
        selectedMinutes={sleepTimerMinutes}
        stopAfterCurrentTrack={stopAfterCurrentTrack}
        styles={styles}
        onClose={() => setIsSleepTimerOpen(false)}
        onToggleStopAfterTrack={() => {
          const next = !stopAfterCurrentTrack;
          stopAfterCurrentTrackRef.current = next;
          setStopAfterCurrentTrack(next);
          if (next) {
            cancelPendingCrossfade();
            if (isRepeating) setIsRepeating(false);
            setSleepTimerMinutes(0);
            setSleepTimerEndsAt(null);
            setSleepTimerRemainingMinutes(0);
            void AsyncStorage.removeItem(SLEEP_TIMER_KEY).catch(() => undefined);
          }
          setNotice(
            next
              ? 'Playback will stop after the current song finishes.'
              : 'Stop after current song canceled.',
          );
          setIsSleepTimerOpen(false);
        }}
        onSelect={(minutes) => {
          setStopAfterCurrentTrack(false);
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
      />
      <EqualizerSheet
        light={isLightTheme}
        onChange={changeEqualizerSettings}
        onClose={() => setIsEqualizerOpen(false)}
        settings={equalizerSettings}
        visible={isEqualizerOpen}
        customPresets={customEqPresets}
        audioRouteLabel={Platform.OS === 'web' ? undefined : audioRouteName}
        onSaveCustomPreset={saveCustomEqPreset}
        onRenameCustomPreset={renameCustomEqPreset}
        onDeleteCustomPreset={deleteCustomEqPreset}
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
  trackFavoriteButton: {
    width: 32,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 2,
  },
  trackFavoriteGlyph: {
    color: COLORS.secondaryText,
    fontSize: 16,
    lineHeight: 20,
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
