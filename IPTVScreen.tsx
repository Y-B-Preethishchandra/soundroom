import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEvent } from "expo";
import * as Network from "expo-network";
import { StatusBar } from "expo-status-bar";
import {
  useVideoPlayer,
  VideoAirPlayButton,
  VideoView,
  type DRMOptions,
  type VideoSource,
} from "expo-video";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import IPTVCastControls from "./IPTVCastControls";
import Pressable from "./src/TVFocusablePressable";
import VlcStreamPlayer from "./src/components/VlcStreamPlayer";
import {
  type Channel,
  getUnsupportedPlaybackOptionError,
  type PlaylistSource,
  resolveDrmType,
  validateHttpUrl,
} from "./src/playlist";
import {
  parseM3uParallel,
  processChannelView,
  serializePlaylistSources,
} from "./src/playlistProcessing";
import {
  type ChannelMetadataField,
  type ChannelSortOrder,
} from "./src/channelFilters";
import {
  type GuideChannel,
  type GuideSource,
  guideChannelMatches,
  parseXmltv,
  type Programme,
} from "./src/guide";
import {
  FAVORITES_KEY,
  GUIDES_KEY,
  MAX_NATIVE_SERIALIZED_IPTV_CHARS,
  MAX_WEB_SERIALIZED_IPTV_CHARS,
  migrateStoredData,
  PLAYLISTS_KEY,
  SETTINGS_KEY,
  STORAGE_SCHEMA_KEY,
  validateSerializedStorageSize,
  type PlayerSettings,
} from "./src/storage";
import {
  cleanupOrphanPersistentChunks,
  readPersistentValue,
  writePersistentValue,
} from "./src/persistentStorage";
import { THEME_COLORS, type ThemeMode } from "./theme";

type IPTVColors = {
  bg: string;
  panel: string;
  panelRaised: string;
  line: string;
  ink: string;
  muted: string;
  subtle: string;
  accent: string;
  accentDark: string;
  accentBorder: string;
  danger: string;
  dangerBg: string;
};

const REQUEST_TIMEOUT_MS = 15_000;
const SOURCE_FETCH_TIMEOUT_MS = 30_000;
const MAX_RETRIES_PER_STREAM = 3;
const RETRY_BASE_DELAY_MS = 1_500;
const QUALITY_LIMITS = [
  null,
  { width: 1280, height: 720 },
  { width: 854, height: 480 },
  { width: 640, height: 360 },
];

type LoadedSource = {
  source: PlaylistSource;
  channels: Channel[];
  invalidStreams?: number;
};

type LoadedGuide = {
  source: GuideSource;
  channels: GuideChannel[];
  programmes: Programme[];
};

type ChannelFilterPicker = ChannelMetadataField | "playlist";

function isNativePlayerUrl(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

function buildVideoSource(channel: Channel, url: string): VideoSource {
  const options = channel.playbackOptions;
  const headers = { ...(options?.headers ?? {}) };
  if (options?.referrer) headers.Referer = options.referrer;
  if (options?.userAgent) headers["User-Agent"] = options.userAgent;

  let drm: DRMOptions | undefined;
  const licenseServer = options?.drm?.licenseUri;
  if (licenseServer) {
    const type = resolveDrmType(options.drm?.method);
    if (type) drm = { type, licenseServer, headers };
  }

  return {
    uri: url,
    headers,
    ...(drm ? { drm } : {}),
  };
}

async function fetchText(url: string, name: string): Promise<string> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SOURCE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Server returned ${response.status} for "${name}".`);
    }
    return await response.text();
  } catch (error) {
    if (timedOut || (error instanceof Error && error.name === "AbortError")) {
      throw new Error(`Loading "${name}" timed out. Try again later.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function loadPlaylist(
  source: PlaylistSource,
  refresh = false,
): Promise<LoadedSource> {
  if (refresh && source.url) {
    const contents = await fetchText(source.url, source.name);
    const parsed = await parseM3uParallel(contents, source.id, source.url);
    return {
      source: {
        ...source,
        contents: undefined,
        cachedContents: contents,
        cachedAt: Date.now(),
      },
      ...parsed,
    };
  }

  if (!refresh && source.cachedContents !== undefined) {
    const parsed = await parseM3uParallel(
      source.cachedContents,
      source.id,
      source.url,
    );
    return { source, ...parsed };
  }

  if (source.contents !== undefined) {
    const parsed = await parseM3uParallel(
      source.contents,
      source.id,
      source.url,
    );
    return {
      source,
      ...parsed,
    };
  }

  if (!source.url) {
    throw new Error(`"${source.name}" has no playlist URL or saved content.`);
  }

  const contents = await fetchText(source.url, source.name);
  const parsed = await parseM3uParallel(contents, source.id, source.url);
  return {
    source: { ...source, cachedContents: contents, cachedAt: Date.now() },
    ...parsed,
  };
}

async function loadGuide(
  source: GuideSource,
  refresh = false,
): Promise<LoadedGuide> {
  if (refresh && source.url) {
    const contents = await fetchText(source.url, source.name);
    return {
      source: {
        ...source,
        contents: undefined,
        cachedContents: contents,
        cachedAt: Date.now(),
      },
      ...parseXmltv(contents, source.id),
    };
  }

  if (!refresh && source.cachedContents !== undefined) {
    return {
      source,
      ...parseXmltv(source.cachedContents, source.id),
    };
  }
  if (source.contents !== undefined) {
    return { source, ...parseXmltv(source.contents, source.id) };
  }

  if (!source.url) {
    throw new Error(`"${source.name}" has no guide URL or saved content.`);
  }

  const contents = await fetchText(source.url, source.name);
  return {
    source: { ...source, cachedContents: contents, cachedAt: Date.now() },
    ...parseXmltv(contents, source.id),
  };
}

function createId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatPlaybackTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const wholeSeconds = Math.floor(seconds);
  const hours = Math.floor(wholeSeconds / 3600);
  const minutes = Math.floor((wholeSeconds % 3600) / 60);
  const remainder = wholeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${
      String(remainder).padStart(2, "0")
    }`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export default function IPTVScreen({
  active,
  bottomInset,
  settings,
  onSettingsChange,
  theme,
}: {
  active: boolean;
  bottomInset: number;
  settings: PlayerSettings;
  onSettingsChange: (settings: PlayerSettings) => void;
  theme: ThemeMode;
}) {
  const [sources, setSources] = useState<PlaylistSource[]>([]);
  const sourcesRef = useRef<PlaylistSource[]>([]);
  const [loadedSources, setLoadedSources] = useState<LoadedSource[]>([]);
  const [favoriteChannelIds, setFavoriteChannelIds] = useState<string[]>([]);
  const favoriteChannelIdsRef = useRef<string[]>([]);
  const favoriteWriteQueueRef = useRef(Promise.resolve());
  const sourceWriteQueueRef = useRef(Promise.resolve());
  const guideWriteQueueRef = useRef(Promise.resolve());
  const [guideSources, setGuideSources] = useState<GuideSource[]>([]);
  const guideSourcesRef = useRef<GuideSource[]>([]);
  const [loadedGuides, setLoadedGuides] = useState<LoadedGuide[]>([]);
  const settingsRef = useRef(settings);
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [sourceType, setSourceType] = useState<"playlist" | "guide">(
    "playlist",
  );
  const [sourceName, setSourceName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceContents, setSourceContents] = useState("");
  const [channelSortOrder, setChannelSortOrder] = useState<ChannelSortOrder>(
    "asc",
  );
  const [countryFilter, setCountryFilter] = useState<string | null>(null);
  const [languageFilter, setLanguageFilter] = useState<string | null>(null);
  const [countryOptions, setCountryOptions] = useState<string[]>([]);
  const [languageOptions, setLanguageOptions] = useState<string[]>([]);
  const [visibleChannels, setVisibleChannels] = useState<Channel[]>([]);
  const [filterPicker, setFilterPicker] = useState<ChannelFilterPicker | null>(
    null,
  );
  const [playerMenu, setPlayerMenu] = useState<"speed" | "subtitles" | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isAdding, setIsAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [isRetrying, setIsRetrying] = useState(false);
  const [isCasting, setIsCasting] = useState(false);
  const [playbackOverride, setPlaybackOverride] = useState<
    {
      channelId: string;
      mode: "vlc" | "native";
      url: string;
      candidateIndex: number;
    } | null
  >(null);
  const [vlcIsPlaying, setVlcIsPlaying] = useState(false);
  const [vlcIsLoading, setVlcIsLoading] = useState(false);
  const [vlcError, setVlcError] = useState("");
  const [vlcRetryKey, setVlcRetryKey] = useState(0);
  const { width } = useWindowDimensions();
  const isCompact = width < 850;
  const colors = useMemo(() => {
    const shared = THEME_COLORS[theme];
    return {
      bg: shared.background,
      panel: shared.surface,
      panelRaised: shared.surfaceRaised,
      line: shared.border,
      ink: shared.primaryText,
      muted: shared.secondaryText,
      subtle: shared.muted,
      accent: shared.accent,
      accentDark: shared.selectedSurface,
      accentBorder: shared.selectedBorder,
      danger: shared.error,
      dangerBg: shared.errorSurface,
    };
  }, [theme]);
  const styles = useMemo(() => createStyles(colors), [colors]);
  const networkState = Network.useNetworkState();
  const isOffline = networkState.isConnected === false;

  const updateSettings = (patch: Partial<PlayerSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    onSettingsChange(next);
  };

  const selectSource = (
    activeSourceId: string,
    additionalSettings: Partial<PlayerSettings> = {},
  ) => {
    if (settingsRef.current.activeSourceId !== activeSourceId) {
      setCountryFilter(null);
      setLanguageFilter(null);
    }
    updateSettings({ ...additionalSettings, activeSourceId });
  };

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const maxSerializedChars = Platform.OS === "web"
    ? MAX_WEB_SERIALIZED_IPTV_CHARS
    : MAX_NATIVE_SERIALIZED_IPTV_CHARS;

  const updatePersistedSources = (
    transform: (current: PlaylistSource[]) => PlaylistSource[],
  ): Promise<PlaylistSource[]> => {
    const operation = sourceWriteQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        refreshGenerationRef.current += 1;
        const next = transform(sourcesRef.current);
        const serialized = await serializePlaylistSources(next);
        validateSerializedStorageSize(serialized, "Saved playlists", maxSerializedChars);
        await writePersistentValue(
          AsyncStorage,
          PLAYLISTS_KEY,
          serialized,
        );
        sourcesRef.current = next;
        setSources(next);
        return next;
      });
    sourceWriteQueueRef.current = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };

  const updatePersistedGuideSources = (
    transform: (current: GuideSource[]) => GuideSource[],
  ): Promise<GuideSource[]> => {
    const operation = guideWriteQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        refreshGenerationRef.current += 1;
        const next = transform(guideSourcesRef.current);
        const serialized = JSON.stringify(next);
        validateSerializedStorageSize(serialized, "Saved programme guides", maxSerializedChars);
        await writePersistentValue(
          AsyncStorage,
          GUIDES_KEY,
          serialized,
        );
        guideSourcesRef.current = next;
        setGuideSources(next);
        return next;
      });
    guideWriteQueueRef.current = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };

  const saveFavoriteChannelIds = (next: string[]) => {
    favoriteChannelIdsRef.current = next;
    setFavoriteChannelIds(next);

    const save = favoriteWriteQueueRef.current.then(() =>
      writePersistentValue(AsyncStorage, FAVORITES_KEY, JSON.stringify(next))
    );
    favoriteWriteQueueRef.current = save.catch(() => undefined);
    void save.catch((saveError: unknown) => {
      setError(
        saveError instanceof Error
          ? `Could not save favourite channels: ${saveError.message}`
          : "Could not save favourite channels.",
      );
    });
  };

  const toggleFavorite = (channelId: string) => {
    const next = new Set(favoriteChannelIdsRef.current);
    if (next.has(channelId)) next.delete(channelId);
    else next.add(channelId);
    saveFavoriteChannelIds([...next]);
  };

  const allChannels = useMemo(
    () => loadedSources.flatMap(({ channels }) => channels),
    [loadedSources],
  );
  useEffect(() => {
    const selectedChannelId = settingsRef.current.selectedChannelId;
    if (
      selectedChannelId &&
      !allChannels.some((channel) => channel.id === selectedChannelId)
    ) {
      updateSettings({ selectedChannelId: null });
    }
  }, [allChannels]);
  const favoriteChannelIdSet = useMemo(
    () => new Set(favoriteChannelIds),
    [favoriteChannelIds],
  );
  const favoriteChannels = useMemo(() => {
    return allChannels.filter((channel) =>
      favoriteChannelIdSet.has(channel.id)
    );
  }, [allChannels, favoriteChannelIdSet]);
  useEffect(() => {
    let cancelled = false;
    const timeout = setTimeout(() => {
      void processChannelView(allChannels, settings.activeSourceId, {
        query: settings.search,
        country: countryFilter,
        language: languageFilter,
        sortOrder: channelSortOrder,
      }).then((view) => {
        if (cancelled) return;
        setCountryOptions(view.countryOptions);
        setLanguageOptions(view.languageOptions);
        setVisibleChannels(view.visibleChannels);
      }).catch((processingError: unknown) => {
        if (cancelled) return;
        setError(
          processingError instanceof Error
            ? `Could not prepare the channel list: ${processingError.message}`
            : "Could not prepare the channel list.",
        );
      });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [
    allChannels,
    channelSortOrder,
    countryFilter,
    languageFilter,
    settings.activeSourceId,
    settings.search,
  ]);
  useEffect(() => {
    if (
      countryFilter &&
      !countryOptions.some(
        (option) => option.toLocaleLowerCase() === countryFilter.toLocaleLowerCase(),
      )
    ) {
      setCountryFilter(null);
    }
  }, [countryFilter, countryOptions]);
  useEffect(() => {
    if (
      languageFilter &&
      !languageOptions.some(
        (option) => option.toLocaleLowerCase() === languageFilter.toLocaleLowerCase(),
      )
    ) {
      setLanguageFilter(null);
    }
  }, [languageFilter, languageOptions]);
  const selectedChannel =
    allChannels.find((channel) => channel.id === settings.selectedChannelId) ??
      null;
  const channelOverride = selectedChannel &&
    playbackOverride?.channelId === selectedChannel.id
    ? playbackOverride
    : null;
  const isUsingVlc = Boolean(
    selectedChannel &&
      !selectedChannel.streamError &&
      (channelOverride
        ? channelOverride.mode === "vlc"
        : !isNativePlayerUrl(selectedChannel.url)),
  );
  const vlcStreamUrl =
    selectedChannel && !selectedChannel.streamError && isUsingVlc
      ? channelOverride?.url ?? selectedChannel.url
      : null;
  const selectedSourceKey = selectedChannel
    ? JSON.stringify([
      selectedChannel.id,
      selectedChannel.url,
      selectedChannel.fallbackUrls ?? [],
    ])
    : null;
  const castStreamUrls = useMemo(
    () =>
      selectedChannel
        ? [selectedChannel.url, ...(selectedChannel.fallbackUrls ?? [])]
        : [],
    [selectedChannel],
  );
  const programmeGuide = useMemo(() => {
    if (!selectedChannel) return [];

    const matchingIds = new Set(
      loadedGuides.flatMap(({ channels }) =>
        channels.filter((guideChannel) =>
          guideChannelMatches(selectedChannel, guideChannel)
        ).map((guideChannel) => `${guideChannel.sourceId}:${guideChannel.id}`)
      ),
    );
    const now = Date.now();
    return loadedGuides
      .flatMap(({ programmes }) => programmes)
      .filter((programme) =>
        matchingIds.has(`${programme.sourceId}:${programme.channelId}`) &&
        programme.stop > now
      )
      .sort((a, b) => a.start - b.start)
      .slice(0, 4);
  }, [loadedGuides, selectedChannel]);

  const player = useVideoPlayer(null, (videoPlayer) => {
    videoPlayer.staysActiveInBackground = true;
  });
  const { status, error: playbackError } = useEvent(player, "statusChange", {
    status: player.status,
  });
  const { isPlaying: nativeIsPlaying } = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const { playbackRate } = useEvent(player, "playbackRateChange", {
    playbackRate: player.playbackRate,
  });
  const { currentTime } = useEvent(player, "timeUpdate", {
    currentTime: player.currentTime,
    currentLiveTimestamp: player.currentLiveTimestamp,
    currentOffsetFromLive: player.currentOffsetFromLive,
    bufferedPosition: player.bufferedPosition,
  });
  const { availableSubtitleTracks } = useEvent(
    player,
    "availableSubtitleTracksChange",
    { availableSubtitleTracks: player.availableSubtitleTracks },
  );
  const { subtitleTrack } = useEvent(player, "subtitleTrackChange", {
    subtitleTrack: player.subtitleTrack,
  });
  const isPlaying = isUsingVlc ? vlcIsPlaying : nativeIsPlaying;
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttemptRef = useRef(0);
  const streamIndexRef = useRef(0);
  const qualityLimitIndexRef = useRef(0);
  const nativeLoadingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeStreamUrlRef = useRef<string | null>(null);
  const sourceLoadingRef = useRef(false);
  const loadedSourceKeyRef = useRef<string | null>(null);
  const vlcDesiredPlayingRef = useRef(false);
  const nativeDesiredPlayingRef = useRef(true);
  const systemPausedNativeRef = useRef(false);
  const refreshGenerationRef = useRef(0);

  useEffect(() => {
    if (nativeIsPlaying) {
      systemPausedNativeRef.current = false;
      nativeDesiredPlayingRef.current = true;
    } else if (
      active &&
      !isCasting &&
      !isUsingVlc &&
      !systemPausedNativeRef.current &&
      status === "readyToPlay"
    ) {
      nativeDesiredPlayingRef.current = false;
    }
  }, [active, isCasting, isUsingVlc, nativeIsPlaying, status]);

  const activateVlcCandidate = useCallback(
    (
      channel: Channel,
      url: string,
      candidateIndex: number,
      recoveryMessageText: string,
      { bumpRetryKey = false }: { bumpRetryKey?: boolean } = {},
    ) => {
      if (Platform.OS === "web") {
        setPlaybackOverride(null);
        vlcDesiredPlayingRef.current = false;
        setVlcIsPlaying(false);
        setVlcIsLoading(false);
        setIsRetrying(false);
        setRecoveryMessage(
          isNativePlayerUrl(url)
            ? recoveryMessageText
            : "This stream protocol is not supported by the web player.",
        );
        return false;
      }
      const vlcCapabilityError = getUnsupportedPlaybackOptionError(
        channel,
        "vlc",
      );
      if (vlcCapabilityError) {
        setPlaybackOverride(null);
        vlcDesiredPlayingRef.current = false;
        setVlcIsPlaying(false);
        setVlcIsLoading(false);
        setIsRetrying(false);
        setVlcError(vlcCapabilityError);
        setRecoveryMessage(vlcCapabilityError);
        return false;
      }
      setPlaybackOverride({
        channelId: channel.id,
        mode: "vlc",
        url,
        candidateIndex,
      });
      vlcDesiredPlayingRef.current = true;
      if (bumpRetryKey) {
        setVlcRetryKey((current) => current + 1);
      }
      setVlcError("");
      setVlcIsLoading(true);
      setVlcIsPlaying(true);
      setRecoveryMessage(recoveryMessageText);
      systemPausedNativeRef.current = true;
      player.pause();
      return true;
    },
    [player],
  );

  useEffect(() => {
    player.timeUpdateEventInterval =
      active && !isCasting && selectedChannel && !selectedChannel.streamError &&
        !isUsingVlc
        ? 1
        : 0;
    const cleanup = () => {
      player.timeUpdateEventInterval = 0;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      if (nativeLoadingTimerRef.current) clearTimeout(nativeLoadingTimerRef.current);
      nativeLoadingTimerRef.current = null;
    };

    if (!active || isCasting) {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      setIsRetrying(false);
      systemPausedNativeRef.current = true;
      player.pause();
      return cleanup;
    }

    if (!selectedChannel) {
      activeStreamUrlRef.current = null;
      loadedSourceKeyRef.current = null;
      systemPausedNativeRef.current = true;
      player.pause();
      return cleanup;
    }

    if (selectedChannel.streamError) {
      activeStreamUrlRef.current = null;
      loadedSourceKeyRef.current = selectedSourceKey;
      systemPausedNativeRef.current = true;
      player.pause();
      setPlaybackOverride(null);
      vlcDesiredPlayingRef.current = false;
      setVlcIsPlaying(false);
      setVlcIsLoading(false);
      setVlcError(selectedChannel.streamError);
      setRecoveryMessage("");
      setIsRetrying(false);
      return cleanup;
    }

    if (loadedSourceKeyRef.current === selectedSourceKey) {
      if (!isUsingVlc) {
        if (nativeDesiredPlayingRef.current) {
          systemPausedNativeRef.current = false;
          player.play();
        }
      } else {
        setVlcIsPlaying(vlcDesiredPlayingRef.current);
        systemPausedNativeRef.current = true;
        player.pause();
      }
      return cleanup;
    }

    setPlayerMenu(null);
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    retryAttemptRef.current = 0;
    streamIndexRef.current = 0;
    qualityLimitIndexRef.current = 0;
    sourceLoadingRef.current = false;
    setRecoveryMessage("");
    setIsRetrying(false);
    loadedSourceKeyRef.current = selectedSourceKey;
    activeStreamUrlRef.current = selectedChannel.url;
    setVlcError("");
    vlcDesiredPlayingRef.current = false;
    setVlcIsPlaying(false);
    setVlcIsLoading(false);
    setPlaybackOverride(null);
    if (!isNativePlayerUrl(selectedChannel.url)) {
      activateVlcCandidate(selectedChannel, selectedChannel.url, 0, "");
      return cleanup;
    }
    const nativePlaybackError = getUnsupportedPlaybackOptionError(
      selectedChannel,
      Platform.OS === "web" ? "web" : "native",
    );
    if (nativePlaybackError) {
      activeStreamUrlRef.current = null;
      loadedSourceKeyRef.current = selectedSourceKey;
      setPlaybackOverride(null);
      vlcDesiredPlayingRef.current = false;
      setVlcIsPlaying(false);
      setVlcIsLoading(false);
      setVlcError(nativePlaybackError);
      setRecoveryMessage(nativePlaybackError);
      setIsRetrying(false);
      systemPausedNativeRef.current = true;
      player.pause();
      return cleanup;
    }
    if (Platform.OS === "ios") player.allowsExternalPlayback = true;
    if (Platform.OS !== "web") player.maxResolution = null;
    if (Platform.OS !== "web") {
      player.bufferOptions = {
        preferredForwardBufferDuration: 10,
        waitsToMinimizeStalling: true,
        minBufferForPlayback: 2,
        maxBufferBytes: 32 * 1024 * 1024,
        prioritizeTimeOverSizeThreshold: true,
      };
    }
    systemPausedNativeRef.current = false;
    nativeDesiredPlayingRef.current = true;
    player.replace(buildVideoSource(selectedChannel, selectedChannel.url));
    player.play();
    return cleanup;
  }, [
    player,
    activateVlcCandidate,
    active,
    isCasting,
    isUsingVlc,
    selectedChannel,
    selectedSourceKey,
  ]);

  useEffect(() => {
    if (!active || isCasting || !selectedChannel || isUsingVlc) return;

    if (status === "loading") {
      sourceLoadingRef.current = true;
      if (nativeLoadingTimerRef.current) clearTimeout(nativeLoadingTimerRef.current);
      nativeLoadingTimerRef.current = setTimeout(() => {
        nativeLoadingTimerRef.current = null;
        setIsRetrying(false);
        const streamUrls = [
          selectedChannel.url,
          ...(selectedChannel.fallbackUrls ?? []),
        ];
        const nextIndex = Math.min(streamIndexRef.current + 1, streamUrls.length - 1);
        if (nextIndex > streamIndexRef.current && nextIndex < streamUrls.length) {
          const nextUrl = streamUrls[nextIndex];
          streamIndexRef.current = nextIndex;
          activeStreamUrlRef.current = nextUrl;
          if (!isNativePlayerUrl(nextUrl)) {
            activateVlcCandidate(
              selectedChannel,
              nextUrl,
              nextIndex,
              "The stream did not respond. Trying another source with VLC…",
            );
            return;
          }
          const nativeError = getUnsupportedPlaybackOptionError(
            selectedChannel,
            Platform.OS === "web" ? "web" : "native",
          );
          if (nativeError) {
            setRecoveryMessage(nativeError);
            return;
          }
          setRecoveryMessage("The stream did not respond. Trying another source…");
          setPlaybackOverride({
            channelId: selectedChannel.id,
            mode: "native",
            url: nextUrl,
            candidateIndex: nextIndex,
          });
          systemPausedNativeRef.current = false;
          nativeDesiredPlayingRef.current = true;
          player.replace(buildVideoSource(selectedChannel, nextUrl));
          player.play();
        } else {
          activateVlcCandidate(
            selectedChannel,
            activeStreamUrlRef.current ?? selectedChannel.url,
            streamIndexRef.current,
            Platform.OS === "web"
              ? "The stream did not respond in time. Check the source or try again."
              : "The stream did not respond. Trying this stream with VLC…",
          );
        }
      }, REQUEST_TIMEOUT_MS);
      return;
    }

    if (status === "readyToPlay") {
      sourceLoadingRef.current = true;
      if (nativeLoadingTimerRef.current) clearTimeout(nativeLoadingTimerRef.current);
      nativeLoadingTimerRef.current = null;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
      retryAttemptRef.current = 0;
      setRecoveryMessage("");
      setIsRetrying(false);
      return;
    }

    if (status !== "error" || !sourceLoadingRef.current) return;

    if (nativeLoadingTimerRef.current) clearTimeout(nativeLoadingTimerRef.current);
    nativeLoadingTimerRef.current = null;

    setIsRetrying(false);
    if (retryTimerRef.current) {
      if (isOffline) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      } else {
        return;
      }
    }

    if (isOffline) {
      setRecoveryMessage(
        "No internet connection. Playback will retry when you reconnect.",
      );
      return;
    }

    if (retryAttemptRef.current < MAX_RETRIES_PER_STREAM) {
      retryAttemptRef.current += 1;
      const nextQualityIndex = Math.min(
        qualityLimitIndexRef.current + 1,
        QUALITY_LIMITS.length - 1,
      );
      const qualityLimit = QUALITY_LIMITS[nextQualityIndex];
      const delay = RETRY_BASE_DELAY_MS * 2 ** (retryAttemptRef.current - 1);
      let qualityMessage = "";
      if (Platform.OS === "web") {
        qualityMessage = " Quality limits are managed by the browser.";
      } else if (qualityLimit) {
        qualityMessage = ` Limiting adaptive quality to ${qualityLimit.height}p.`;
      }
      setRecoveryMessage(
        `Stream interrupted. Retry ${retryAttemptRef.current}/${MAX_RETRIES_PER_STREAM} in ${
          Math.ceil(delay / 1000)
        }s.${qualityMessage}`,
      );
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        qualityLimitIndexRef.current = nextQualityIndex;
        const appliedQualityLimit = QUALITY_LIMITS[nextQualityIndex];
        if (Platform.OS !== "web") {
          player.maxResolution = appliedQualityLimit;
        }
        setIsRetrying(true);
        if (activeStreamUrlRef.current) {
          player.replace(buildVideoSource(
            selectedChannel,
            activeStreamUrlRef.current,
          ));
          player.play();
        }
      }, delay);
      return;
    }

    const streamUrls = [
      selectedChannel.url,
      ...(selectedChannel.fallbackUrls ?? []),
    ];
    const nextStreamIndex = streamIndexRef.current + 1;
    if (nextStreamIndex < streamUrls.length) {
      const nextUrl = streamUrls[nextStreamIndex];
      streamIndexRef.current = nextStreamIndex;
      activeStreamUrlRef.current = nextUrl;
      retryAttemptRef.current = 0;
      qualityLimitIndexRef.current = 0;
      if (!isNativePlayerUrl(nextUrl)) {
        activateVlcCandidate(
          selectedChannel,
          nextUrl,
          nextStreamIndex,
          "Trying this backup stream with VLC…",
        );
        return;
      }
      const nativeError = getUnsupportedPlaybackOptionError(
        selectedChannel,
        Platform.OS === "web" ? "web" : "native",
      );
      if (nativeError) {
        setRecoveryMessage(nativeError);
        return;
      }
      if (Platform.OS !== "web") player.maxResolution = null;
      setRecoveryMessage(
        `Primary stream unavailable. Trying backup stream ${nextStreamIndex} of ${
          streamUrls.length - 1
        }…`,
      );
      setPlaybackOverride({
        channelId: selectedChannel.id,
        mode: "native",
        url: nextUrl,
        candidateIndex: nextStreamIndex,
      });
      systemPausedNativeRef.current = false;
      nativeDesiredPlayingRef.current = true;
      setIsRetrying(true);
      player.replace(buildVideoSource(selectedChannel, nextUrl));
      player.play();
      return;
    }

    if (Platform.OS !== "web") {
      activateVlcCandidate(
        selectedChannel,
        activeStreamUrlRef.current ?? selectedChannel.url,
        streamIndexRef.current,
        "Trying this stream with VLC…",
      );
      return;
    }

    setRecoveryMessage(
      "Could not recover this stream. Check the source or try again.",
    );
  }, [
    activateVlcCandidate,
    isOffline,
    active,
    isCasting,
    isUsingVlc,
    player,
    selectedChannel?.fallbackUrls,
    selectedChannel?.id,
    selectedChannel?.url,
    status,
  ]);

  const retryPlayback = () => {
    if (!selectedChannel || isCasting) return;
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
    if (nativeLoadingTimerRef.current) clearTimeout(nativeLoadingTimerRef.current);
    nativeLoadingTimerRef.current = null;
    retryAttemptRef.current = 0;
    streamIndexRef.current = 0;
    qualityLimitIndexRef.current = 0;
    activeStreamUrlRef.current = selectedChannel.url;
    sourceLoadingRef.current = false;

    if (!isNativePlayerUrl(selectedChannel.url)) {
      if (
        activateVlcCandidate(
          selectedChannel,
          selectedChannel.url,
          0,
          "Retrying the primary stream with VLC…",
          { bumpRetryKey: true },
        )
      ) {
        setIsRetrying(true);
      }
      return;
    }

    const nativeError = getUnsupportedPlaybackOptionError(
      selectedChannel,
      Platform.OS === "web" ? "web" : "native",
    );
    if (nativeError) {
      setPlaybackOverride(null);
      vlcDesiredPlayingRef.current = false;
      setVlcError(nativeError);
      setVlcIsPlaying(false);
      setVlcIsLoading(false);
      setIsRetrying(false);
      setRecoveryMessage(nativeError);
      systemPausedNativeRef.current = true;
      player.pause();
      return;
    }

    setPlaybackOverride(null);
    vlcDesiredPlayingRef.current = false;
    setVlcError("");
    setVlcIsPlaying(false);
    setVlcIsLoading(false);
    if (Platform.OS !== "web") player.maxResolution = null;
    setRecoveryMessage("Retrying the primary stream…");
    systemPausedNativeRef.current = false;
    nativeDesiredPlayingRef.current = true;
    setIsRetrying(true);
    player.replace(buildVideoSource(selectedChannel, selectedChannel.url));
    player.play();
  };

  const canSeek = Boolean(
    selectedChannel &&
      !isUsingVlc &&
      !isCasting &&
      !player.isLive &&
      Number.isFinite(player.duration) &&
      player.duration > 0,
  );

  const onCastingChange = useCallback((casting: boolean) => {
    setIsCasting(casting);
    if (casting) {
      systemPausedNativeRef.current = true;
      player.pause();
    }
  }, [player]);
  const onCastError = useCallback((message: string) => {
    setError(message);
  }, []);
  const onVlcError = useCallback((message: string) => {
    if (!selectedChannel) {
      setVlcError(message);
      setRecoveryMessage(message);
      setVlcIsPlaying(false);
      setVlcIsLoading(false);
      setIsRetrying(false);
      return;
    }
    const candidates = [
      selectedChannel.url,
      ...(selectedChannel.fallbackUrls ?? []),
    ];
    const currentIndex =
      playbackOverride?.channelId === selectedChannel.id
        ? playbackOverride.candidateIndex
        : streamIndexRef.current;
    const nextIndex = Math.max(0, currentIndex) + 1;
    if (nextIndex < candidates.length) {
      const nextUrl = candidates[nextIndex];
      streamIndexRef.current = nextIndex;
      activeStreamUrlRef.current = nextUrl;
      if (isNativePlayerUrl(nextUrl)) {
        const nativeError = getUnsupportedPlaybackOptionError(
          selectedChannel,
          Platform.OS === "web" ? "web" : "native",
        );
        if (!nativeError) {
          setPlaybackOverride({
            channelId: selectedChannel.id,
            mode: "native",
            url: nextUrl,
            candidateIndex: nextIndex,
          });
          vlcDesiredPlayingRef.current = false;
          setVlcError("");
          setVlcIsPlaying(false);
          setVlcIsLoading(false);
          retryAttemptRef.current = 0;
          qualityLimitIndexRef.current = 0;
          sourceLoadingRef.current = false;
          if (Platform.OS !== "web") player.maxResolution = null;
          setRecoveryMessage(
            `Trying backup stream ${nextIndex + 1} of ${candidates.length}…`,
          );
          systemPausedNativeRef.current = false;
          nativeDesiredPlayingRef.current = true;
          setIsRetrying(true);
          player.replace(buildVideoSource(selectedChannel, nextUrl));
          player.play();
          return;
        }
      }
      if (
        activateVlcCandidate(
          selectedChannel,
          nextUrl,
          nextIndex,
          `Trying backup stream ${nextIndex + 1} of ${candidates.length} with VLC…`,
          { bumpRetryKey: true },
        )
      ) {
        setIsRetrying(true);
      }
      return;
    }
    setVlcError(message);
    setRecoveryMessage(message);
    vlcDesiredPlayingRef.current = false;
    setVlcIsPlaying(false);
    setVlcIsLoading(false);
    setIsRetrying(false);
  }, [activateVlcCandidate, playbackOverride, player, selectedChannel]);
  const onVlcLoading = useCallback((loading: boolean) => {
    setVlcIsLoading(loading);
    if (!loading) setIsRetrying(false);
  }, []);
  const onVlcPlaying = useCallback((playing: boolean) => {
    setVlcIsPlaying(playing);
    if (playing) {
      vlcDesiredPlayingRef.current = true;
      setIsRetrying(false);
      setRecoveryMessage("");
    }
  }, []);

  const refreshAll = useCallback(async (
    playlistSnapshot: PlaylistSource[],
    guideSnapshot: GuideSource[],
    showLoading: boolean,
  ) => {
    const refreshGeneration = ++refreshGenerationRef.current;
    if (showLoading) setIsLoading(true);
    const failures: string[] = [];

    try {
      const [playlistResults, guideResults] = await Promise.all([
        Promise.allSettled(
          playlistSnapshot.map((source) => loadPlaylist(source, true)),
        ),
        Promise.allSettled(
          guideSnapshot.map((source) => loadGuide(source, true)),
        ),
      ]);
      if (refreshGeneration !== refreshGenerationRef.current) return;
      const refreshedPlaylists = new Map<string, LoadedSource>();
      const refreshedGuides = new Map<string, LoadedGuide>();

      const [playlistFallbacks, guideFallbacks] = await Promise.all([
        Promise.all(
          playlistSnapshot.map(async (source, index) => {
            if (
              playlistResults[index].status !== "rejected" ||
              (source.contents === undefined &&
                source.cachedContents === undefined)
            ) {
              return null;
            }
            try {
              return await loadPlaylist(source);
            } catch {
              return null;
            }
          }),
        ),
        Promise.all(
          guideSnapshot.map(async (source, index) => {
            if (
              guideResults[index].status !== "rejected" ||
              (source.contents === undefined &&
                source.cachedContents === undefined)
            ) {
              return null;
            }
            try {
              return await loadGuide(source);
            } catch {
              return null;
            }
          }),
        ),
      ]);
      if (refreshGeneration !== refreshGenerationRef.current) return;

      for (let index = 0; index < playlistResults.length; index += 1) {
        const result = playlistResults[index];
        const source = playlistSnapshot[index];
        if (result.status === "fulfilled") {
          refreshedPlaylists.set(source.id, result.value);
        } else {
          failures.push(
            result.reason instanceof Error
              ? result.reason.message
              : `Could not refresh "${source.name}".`,
          );
          const fallback = playlistFallbacks[index];
          if (fallback) refreshedPlaylists.set(source.id, fallback);
        }
      }

      for (let index = 0; index < guideResults.length; index += 1) {
        const result = guideResults[index];
        const source = guideSnapshot[index];
        if (result.status === "fulfilled") {
          refreshedGuides.set(source.id, result.value);
        } else {
          failures.push(
            result.reason instanceof Error
              ? result.reason.message
              : `Could not refresh "${source.name}".`,
          );
          const fallback = guideFallbacks[index];
          if (fallback) refreshedGuides.set(source.id, fallback);
        }
      }

      const currentSources = sourcesRef.current;
      const currentGuides = guideSourcesRef.current;
      const nextSources = currentSources.map((source) =>
        refreshedPlaylists.get(source.id)?.source ?? source
      );
      const nextGuides = currentGuides.map((source) =>
        refreshedGuides.get(source.id)?.source ?? source
      );
      try {
        const writeSources = sourceWriteQueueRef.current
          .catch(() => undefined)
          .then(async () => {
            if (refreshGeneration !== refreshGenerationRef.current) return;
            if (
              !nextSources.some((source, index) =>
                source.cachedContents !== currentSources[index]?.cachedContents
              )
            ) return;
            const serialized = await serializePlaylistSources(nextSources);
            validateSerializedStorageSize(serialized, "Saved playlists", maxSerializedChars);
            if (refreshGeneration !== refreshGenerationRef.current) return;
            await writePersistentValue(
              AsyncStorage,
              PLAYLISTS_KEY,
              serialized,
            );
            if (refreshGeneration !== refreshGenerationRef.current) return;
            sourcesRef.current = nextSources;
            setSources(nextSources);
          });
        sourceWriteQueueRef.current = writeSources.catch(() => undefined);
        await writeSources;

        const writeGuides = guideWriteQueueRef.current
          .catch(() => undefined)
          .then(async () => {
            if (refreshGeneration !== refreshGenerationRef.current) return;
            if (
              !nextGuides.some((source, index) =>
                source.cachedContents !== currentGuides[index]?.cachedContents
              )
            ) return;
            const serializedGuides = JSON.stringify(nextGuides);
            validateSerializedStorageSize(serializedGuides, "Saved programme guides", maxSerializedChars);
            if (refreshGeneration !== refreshGenerationRef.current) return;
            await writePersistentValue(
              AsyncStorage,
              GUIDES_KEY,
              serializedGuides,
            );
            if (refreshGeneration !== refreshGenerationRef.current) return;
            guideSourcesRef.current = nextGuides;
            setGuideSources(nextGuides);
          });
        guideWriteQueueRef.current = writeGuides.catch(() => undefined);
        await writeGuides;
      } catch (saveError) {
        failures.push(
          saveError instanceof Error
            ? `Could not save refreshed source data: ${saveError.message}`
            : "Could not save refreshed source data.",
        );
      }

      if (refreshGeneration !== refreshGenerationRef.current) return;
      setLoadedSources((current) =>
        sourcesRef.current.flatMap((source) => {
          const refreshed = refreshedPlaylists.get(source.id);
          const previous = current.find((item) => item.source.id === source.id);
          const loaded = refreshed ?? previous;
          return loaded ? [{ ...loaded, source }] : [];
        })
      );
      setLoadedGuides((current) =>
        guideSourcesRef.current.flatMap((source) => {
          const refreshed = refreshedGuides.get(source.id);
          const previous = current.find((item) => item.source.id === source.id);
          const loaded = refreshed ?? previous;
          return loaded ? [{ ...loaded, source }] : [];
        })
      );
      setError(failures.join(" "));
    } finally {
      if (showLoading) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      try {
        const [playlists, guides, favorites, settings, schemaVersion] = await Promise.all([
          readPersistentValue(AsyncStorage, PLAYLISTS_KEY),
          readPersistentValue(AsyncStorage, GUIDES_KEY),
          readPersistentValue(AsyncStorage, FAVORITES_KEY),
          AsyncStorage.getItem(SETTINGS_KEY),
          AsyncStorage.getItem(STORAGE_SCHEMA_KEY),
        ]);
        await cleanupOrphanPersistentChunks(AsyncStorage, [
          PLAYLISTS_KEY,
          GUIDES_KEY,
          FAVORITES_KEY,
        ]).catch(() => undefined);
        const migrated = migrateStoredData({
          [PLAYLISTS_KEY]: playlists,
          [GUIDES_KEY]: guides,
          [FAVORITES_KEY]: favorites,
          [SETTINGS_KEY]: settings,
          [STORAGE_SCHEMA_KEY]: schemaVersion,
        });
        const migrationFailures: string[] = [];
        for (const [key, value] of Object.entries(migrated.writes)) {
          try {
            await writePersistentValue(AsyncStorage, key, value);
          } catch {
            migrationFailures.push("Could not save migrated data.");
          }
        }
        const restoredSources = migrated.sources;
        const restoredGuides = migrated.guides;
        const restoredSettings = migrated.settings;

        const cachedPlaylists: LoadedSource[] = [];
        const cachedGuides: LoadedGuide[] = [];
        const cacheFailures: string[] = migrationFailures;
        const cachedPlaylistResults = await Promise.allSettled(
          restoredSources.map((source) => {
            const contents = source.contents ?? source.cachedContents;
            return contents === undefined
              ? Promise.resolve(null)
              : loadPlaylist(source);
          }),
        );
        for (let index = 0; index < cachedPlaylistResults.length; index += 1) {
          const result = cachedPlaylistResults[index];
          const source = restoredSources[index];
          if (result.status === "fulfilled") {
            if (result.value) cachedPlaylists.push(result.value);
          } else {
            const cacheError = result.reason;
            cacheFailures.push(
              cacheError instanceof Error
                ? `Saved playlist "${source.name}" could not be loaded: ${cacheError.message}`
                : `Saved playlist "${source.name}" could not be loaded.`,
            );
          }
        }
        for (const source of restoredGuides) {
          const contents = source.contents ?? source.cachedContents;
          if (contents === undefined) continue;
          try {
            cachedGuides.push({
              source,
              ...parseXmltv(contents, source.id),
            });
          } catch (cacheError) {
            cacheFailures.push(
              cacheError instanceof Error
                ? `Saved guide "${source.name}" could not be loaded: ${cacheError.message}`
                : `Saved guide "${source.name}" could not be loaded.`,
            );
          }
        }

        if (cancelled) return;
        sourcesRef.current = restoredSources;
        guideSourcesRef.current = restoredGuides;
        favoriteChannelIdsRef.current = migrated.favoriteChannelIds;
        const restoredLoadedChannelIds = new Set(
          cachedPlaylists.flatMap((loaded) => loaded.channels.map((channel) => channel.id)),
        );
        const normalizedSettings: PlayerSettings = {
          ...restoredSettings,
          activeSourceId:
            restoredSettings.activeSourceId === "all" ||
            restoredSources.some((source) => source.id === restoredSettings.activeSourceId)
              ? restoredSettings.activeSourceId
              : "all",
          selectedChannelId:
            restoredSettings.selectedChannelId &&
            restoredLoadedChannelIds.has(restoredSettings.selectedChannelId)
              ? restoredSettings.selectedChannelId
              : null,
        };
        settingsRef.current = normalizedSettings;
        setSources(restoredSources);
        setGuideSources(restoredGuides);
        setFavoriteChannelIds(migrated.favoriteChannelIds);
        onSettingsChange(normalizedSettings);
        setLoadedSources(cachedPlaylists);
        setLoadedGuides(cachedGuides);
        setError(cacheFailures.join(" "));
        setIsLoading(false);
        void refreshAll(restoredSources, restoredGuides, false);
      } catch (restoreError) {
        if (!cancelled) {
          setError(
            restoreError instanceof Error
              ? `Could not restore saved data: ${restoreError.message}`
              : "Could not restore saved data.",
          );
          setIsLoading(false);
        }
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [onSettingsChange, refreshAll]);

  const addSource = async () => {
    setError("");
    setNotice("");
    setIsAdding(true);
    try {
      const url = sourceUrl.trim() ? validateHttpUrl(sourceUrl) : undefined;
      const contents = sourceContents.trim() || undefined;
      if (!url && !contents) {
        throw new Error(
          sourceType === "playlist"
            ? "Enter a playlist URL or paste M3U playlist text."
            : "Enter a guide URL or paste XMLTV content.",
        );
      }
      if (url && contents) {
        throw new Error(
          `Choose either a ${sourceType === "playlist" ? "playlist" : "guide"} URL or pasted content, not both.`,
        );
      }

      const id = createId();
      const fallbackName = url
        ? new URL(url).pathname.split("/").filter(Boolean).pop()
        : undefined;
      const name = sourceName.trim() || fallbackName ||
        `${sourceType === "playlist" ? "Playlist" : "Guide"} ${
          sourceType === "playlist"
            ? sourcesRef.current.length + 1
            : guideSourcesRef.current.length + 1
        }`;

      if (sourceType === "playlist") {
        const source: PlaylistSource = {
          id,
          name,
          ...(url ? { url } : {}),
          ...(contents ? { contents } : {}),
        };
        const loaded = await loadPlaylist(source);
        await updatePersistedSources((current) => [...current, loaded.source]);
        setLoadedSources((current) => [...current, loaded]);
        setCountryFilter(null);
        setLanguageFilter(null);
        selectSource("all", {
          selectedChannelId: loaded.channels[0].id,
        });
        setNotice(
          `Added ${loaded.channels.length} channels from ${source.name}.` +
            (loaded.invalidStreams
              ? ` ${loaded.invalidStreams} channel${
                loaded.invalidStreams === 1 ? " has" : "s have"
              } unsupported or missing stream URLs and will show an error.`
              : ""),
        );
      } else {
        const source: GuideSource = {
          id,
          name,
          ...(url ? { url } : {}),
          ...(contents ? { contents } : {}),
        };
        const loaded = await loadGuide(source);
        await updatePersistedGuideSources((current) => [...current, loaded.source]);
        setLoadedGuides((current) => [...current, loaded]);
        setNotice(
          `Added ${loaded.programmes.length} programmes from ${source.name}.`,
        );
      }

      setSourceName("");
      setSourceUrl("");
      setSourceContents("");
      setSourceModalOpen(false);
    } catch (addError) {
      setError(
        addError instanceof Error
          ? addError.message
          : `Could not add this ${
            sourceType === "playlist" ? "playlist" : "guide"
          }.`,
      );
    } finally {
      setIsAdding(false);
    }
  };

  const removeSource = async (source: PlaylistSource) => {
    try {
      await updatePersistedSources((current) =>
        current.filter((item) => item.id !== source.id)
      );
      setLoadedSources((current) =>
        current.filter((item) => item.source.id !== source.id)
      );
      const removedChannelIds = new Set(
        allChannels
          .filter((channel) => channel.sourceId === source.id)
          .map((channel) => channel.id),
      );
      if (removedChannelIds.size > 0) {
        saveFavoriteChannelIds(
          favoriteChannelIdsRef.current.filter((id) =>
            !removedChannelIds.has(id)
          ),
        );
      }
      if (settingsRef.current.activeSourceId === source.id) {
        selectSource("all");
      }
      const selectedChannel = allChannels.find((channel) =>
        channel.id === settingsRef.current.selectedChannelId
      );
      if (selectedChannel?.sourceId === source.id) {
        updateSettings({ selectedChannelId: null });
      }
      setNotice(`Removed ${source.name}.`);
      setError("");
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? `Could not remove playlist: ${removeError.message}`
          : "Could not remove this playlist.",
      );
    }
  };

  const removeGuide = async (source: GuideSource) => {
    try {
      await updatePersistedGuideSources((current) =>
        current.filter((item) => item.id !== source.id)
      );
      setLoadedGuides((current) =>
        current.filter((item) => item.source.id !== source.id)
      );
      setNotice(`Removed guide ${source.name}.`);
      setError("");
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? `Could not remove guide: ${removeError.message}`
          : "Could not remove this guide.",
      );
    }
  };

  const renderChannelRow = (item: Channel, index: number) => {
    const active = settings.selectedChannelId === item.id;
    const isFavorite = favoriteChannelIdSet.has(item.id);
    return (
      <View
        style={[
          styles.channelRow,
          active && styles.channelRowActive,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={item.streamError
            ? `${item.name}, error: ${item.streamError}`
            : item.name}
          accessibilityState={{ selected: active }}
          onPress={() => updateSettings({ selectedChannelId: item.id })}
          style={({ pressed }) => [
            styles.channelRowMain,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.channelIndex}>
            <Text style={styles.channelIndexText}>
              {String(index + 1).padStart(2, "0")}
            </Text>
          </View>
          <View style={styles.channelInfo}>
            <Text style={styles.channelName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text
              style={[
                styles.channelMeta,
                item.streamError && styles.channelErrorMeta,
              ]}
              numberOfLines={1}
            >
              {item.streamError
                ? `Error: ${item.streamError}`
                : item.group ||
                  sources.find((source) => source.id === item.sourceId)?.name}
            </Text>
          </View>
          <Text
            style={item.streamError
              ? styles.channelErrorLabel
              : active
              ? styles.playingLabel
              : styles.rowPlay}
          >
            {item.streamError ? "ERROR" : active ? "PLAYING" : "▶"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isFavorite
            ? `Remove ${item.name} from favourites`
            : `Add ${item.name} to favourites`}
          accessibilityState={{ selected: isFavorite }}
          onPress={() => toggleFavorite(item.id)}
          style={({ pressed }) => [
            styles.favoriteButton,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.favoriteGlyph}>{isFavorite ? "★" : "☆"}</Text>
        </Pressable>
      </View>
    );
  };

  const refreshSources = () =>
    refreshAll(sourcesRef.current, guideSourcesRef.current, true);

  return (
    <View style={styles.app}>
      {active && <StatusBar style={theme === "dark" ? "light" : "dark"} />}
      <ScrollView
        contentContainerStyle={[styles.page, { paddingBottom: bottomInset }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.container}>
          <View style={styles.header}>
            <View>
              <Text style={styles.brandEyebrow}>YOUR MUSIC AND STREAMS</Text>
              <Text style={styles.brand}>
                WAVEDECK
              </Text>
            </View>
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                disabled={isLoading}
                onPress={() => {
                  setError("");
                  setNotice("");
                  setSourceType("playlist");
                  setSourceModalOpen(true);
                }}
                style={({ pressed }) => [
                  styles.addButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.addButtonText}>＋ Add source</Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.layout, isCompact && styles.layoutCompact]}>
            <View style={styles.mainColumn}>
              <View style={styles.playerCard}>
                {selectedChannel
                  ? (
                    selectedChannel.streamError
                      ? (
                        <View style={styles.playerEmpty}>
                          <Text style={styles.emptyTitle}>
                            Channel unavailable
                          </Text>
                        </View>
                      )
                      : isUsingVlc && vlcStreamUrl
                      ? (
                        <VlcStreamPlayer
                          key={`${selectedChannel.id}:${vlcRetryKey}`}
                          uri={vlcStreamUrl}
                          playbackOptions={selectedChannel.playbackOptions}
                          paused={!active || !vlcIsPlaying || isCasting}
                          retryKey={vlcRetryKey}
                          style={styles.video}
                          onError={onVlcError}
                          onLoading={onVlcLoading}
                          onPlaying={onVlcPlaying}
                        />
                      )
                      : (
                        <VideoView
                          player={player}
                          style={styles.video}
                          contentFit="contain"
                          nativeControls
                          fullscreenOptions={{ enable: true }}
                          allowsPictureInPicture={Platform.OS !== "web" &&
                            !isCasting}
                          startsPictureInPictureAutomatically={
                            Platform.OS !== "web" && !isCasting
                          }
                        />
                      )
                  )
                  : (
                    <View style={styles.playerEmpty}>
                      <View style={styles.playGlyph}>
                        <Text style={styles.playGlyphText}>▶</Text>
                      </View>
                      <Text style={styles.emptyTitle}>
                        Pick a channel to start watching
                      </Text>
                      <Text style={styles.emptyCopy}>
                        Add an M3U playlist, then choose a stream from your
                        library.
                      </Text>
                    </View>
                  )}
              </View>

              {selectedChannel && !selectedChannel.streamError
                ? (
                  <View style={styles.playerControls}>
                    {Platform.OS !== "web" && !isUsingVlc
                      ? (
                        <View style={styles.destinationControls}>
                          <View style={styles.destinationHeader}>
                            <Text style={styles.destinationTitle}>
                              SEND VIDEO TO
                            </Text>
                            {isCasting
                              ? (
                                <Text style={styles.castingLabel}>
                                  CASTING
                                </Text>
                              )
                              : null}
                          </View>
                          <View style={styles.destinationOptions}>
                            {Platform.OS === "ios"
                              ? (
                                <View style={styles.destinationOption}>
                                  <VideoAirPlayButton
                                    accessibilityLabel="AirPlay video"
                                    activeTint={colors.accent}
                                    tint={colors.ink}
                                    style={styles.routeButton}
                                  />
                                  <Text style={styles.destinationOptionLabel}>
                                    AirPlay
                                  </Text>
                                </View>
                              )
                              : null}
                            <View style={styles.destinationOption}>
                              <IPTVCastControls
                                channelId={selectedChannel.id}
                                channelName={selectedChannel.name}
                                streamUrl={selectedChannel.url}
                                streamUrls={castStreamUrls}
                                tintColor={colors.ink}
                                onCastingChange={onCastingChange}
                                onError={onCastError}
                              />
                              <Text style={styles.destinationOptionLabel}>
                                Chromecast
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.destinationNote}>
                            AirPlay and Chromecast send video to a display.
                            Bluetooth routes audio only; choose it from your
                            device's media output controls.
                          </Text>
                        </View>
                      )
                      : isUsingVlc
                      ? (
                        <View style={styles.destinationControls}>
                          <Text style={styles.destinationNote}>
                            This stream is playing with VLC on this device.
                            AirPlay and Chromecast are unavailable for it.
                          </Text>
                        </View>
                      )
                      : null}
                    <View style={styles.playerControlRow}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Rewind 10 seconds"
                        disabled={!canSeek}
                        onPress={() => player.seekBy(-10)}
                        style={({ pressed }) => [
                          styles.controlButton,
                          !canSeek && styles.controlButtonDisabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.controlButtonText}>↶ 10s</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={isPlaying ? "Pause" : "Play"}
                        disabled={isCasting}
                        onPress={() => {
                          if (isUsingVlc) {
                            const nextPlaying = !vlcDesiredPlayingRef.current;
                            vlcDesiredPlayingRef.current = nextPlaying;
                            setVlcIsPlaying(nextPlaying);
                          } else if (isPlaying) {
                            nativeDesiredPlayingRef.current = false;
                            player.pause();
                          } else {
                            systemPausedNativeRef.current = false;
                            nativeDesiredPlayingRef.current = true;
                            player.play();
                          }
                        }}
                        style={({ pressed }) => [
                          styles.primaryControlButton,
                          isCasting && styles.controlButtonDisabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.primaryControlText}>
                          {isPlaying ? "Ⅱ" : "▶"}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Fast forward 10 seconds"
                        disabled={!canSeek}
                        onPress={() => player.seekBy(10)}
                        style={({ pressed }) => [
                          styles.controlButton,
                          !canSeek && styles.controlButtonDisabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.controlButtonText}>10s ↷</Text>
                      </Pressable>
                      <Text style={styles.playbackTime}>
                        {isUsingVlc
                          ? "LIVE"
                          : `${formatPlaybackTime(currentTime)} / ${
                            player.isLive
                              ? "LIVE"
                              : formatPlaybackTime(player.duration)
                          }`}
                      </Text>
                      <View style={styles.controlSpacer} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Playback speed ${playbackRate} times`}
                        accessibilityState={{
                          expanded: playerMenu === "speed",
                        }}
                        disabled={isCasting || isUsingVlc}
                        onPress={() =>
                          setPlayerMenu((current) =>
                            current === "speed" ? null : "speed"
                          )}
                        style={({ pressed }) => [
                          styles.controlButton,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.controlButtonText}>
                          {playbackRate}×
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Subtitles: ${
                          subtitleTrack?.label || "Off"
                        }`}
                        accessibilityState={{
                          expanded: playerMenu === "subtitles",
                        }}
                        disabled={isCasting || isUsingVlc}
                        onPress={() =>
                          setPlayerMenu((current) =>
                            current === "subtitles" ? null : "subtitles"
                          )}
                        style={({ pressed }) => [
                          styles.controlButton,
                          subtitleTrack && styles.controlButtonActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.controlButtonText}>CC</Text>
                      </Pressable>
                    </View>

                    {playerMenu === "speed"
                      ? (
                        <View style={styles.playerMenu}>
                          <Text style={styles.playerMenuTitle}>
                            PLAYBACK SPEED
                          </Text>
                          <View style={styles.playerMenuOptions}>
                            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                              <Pressable
                                key={rate}
                                accessibilityRole="button"
                                accessibilityState={{
                                  selected: playbackRate === rate,
                                }}
                                onPress={() => {
                                  player.playbackRate = rate;
                                  setPlayerMenu(null);
                                }}
                                style={[
                                  styles.playerMenuOption,
                                  playbackRate === rate &&
                                  styles.playerMenuOptionSelected,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.playerMenuOptionText,
                                    playbackRate === rate &&
                                    styles.playerMenuOptionTextSelected,
                                  ]}
                                >
                                  {rate}×
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </View>
                      )
                      : null}

                    {playerMenu === "subtitles"
                      ? (
                        <View style={styles.playerMenu}>
                          <Text style={styles.playerMenuTitle}>SUBTITLES</Text>
                          {availableSubtitleTracks.length > 0
                            ? (
                              <>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityState={{
                                    selected: subtitleTrack === null,
                                  }}
                                  onPress={() => {
                                    player.subtitleTrack = null;
                                    setPlayerMenu(null);
                                  }}
                                  style={styles.subtitleOption}
                                >
                                  <Text style={styles.playerMenuOptionText}>
                                    Off
                                  </Text>
                                </Pressable>
                                {availableSubtitleTracks.map((track, index) => {
                                  const selected =
                                    subtitleTrack?.id === track.id &&
                                      track.id !== undefined ||
                                    subtitleTrack?.language ===
                                          track.language &&
                                      subtitleTrack?.label === track.label;
                                  return (
                                    <Pressable
                                      key={`${
                                        track.id ?? track.language
                                      }-${index}`}
                                      accessibilityRole="button"
                                      accessibilityState={{ selected }}
                                      onPress={() => {
                                        player.subtitleTrack = track;
                                        setPlayerMenu(null);
                                      }}
                                      style={styles.subtitleOption}
                                    >
                                      <Text
                                        style={[
                                          styles.playerMenuOptionText,
                                          selected &&
                                          styles.playerMenuOptionTextSelected,
                                        ]}
                                      >
                                        {track.label || track.name ||
                                          track.language ||
                                          `Subtitle ${index + 1}`}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              </>
                            )
                            : (
                              <Text style={styles.subtitleUnavailable}>
                                {Platform.OS === "web"
                                  ? "Embedded subtitle tracks are not available in the web player."
                                  : "This stream does not provide any embedded subtitle tracks."}
                              </Text>
                            )}
                        </View>
                      )
                      : null}

                    {player.isLive || isUsingVlc
                      ? (
                        <Text style={styles.livePlaybackHint}>
                          Live stream — rewind and fast-forward are unavailable.
                        </Text>
                      )
                      : null}
                  </View>
                )
                : null}

              <View style={styles.nowPlaying}>
                <View style={styles.nowPlayingText}>
                  <Text style={styles.sectionEyebrow}>
                    {selectedChannel ? "NOW PLAYING" : "READY WHEN YOU ARE"}
                  </Text>
                  <Text style={styles.nowTitle} numberOfLines={1}>
                    {selectedChannel?.name ?? "Your IPTV player"}
                  </Text>
                  {selectedChannel?.group
                    ? (
                      <Text style={styles.mutedText}>
                        {selectedChannel.group}
                      </Text>
                    )
                    : null}
                </View>
                {selectedChannel && !selectedChannel.streamError &&
                    (isRetrying ||
                      (isUsingVlc ? vlcIsLoading : status === "loading"))
                  ? <ActivityIndicator color={colors.accent} />
                  : null}
              </View>

              {selectedChannel &&
                (selectedChannel.streamError ||
                  (isUsingVlc ? vlcError : playbackError?.message))
                ? (
                  <Text style={styles.errorBanner}>
                    Channel error: {selectedChannel.streamError ??
                      (isUsingVlc ? vlcError : playbackError?.message)}
                  </Text>
                )
                : null}

              {selectedChannel && !selectedChannel.streamError &&
                  (recoveryMessage || isOffline)
                ? (
                  <View style={styles.recoveryPanel}>
                    <Text style={styles.recoveryText}>
                      {isOffline
                        ? "No internet connection. Playback will retry when you reconnect."
                        : recoveryMessage}
                    </Text>
                    {(status === "error" || Boolean(vlcError)) && !isOffline &&
                        Platform.OS !== "web"
                      ? (
                        <Pressable
                          accessibilityRole="button"
                          onPress={retryPlayback}
                          style={styles.retryButton}
                        >
                          <Text style={styles.retryButtonText}>Retry now</Text>
                        </Pressable>
                      )
                      : null}
                  </View>
                )
                : null}

              <View style={styles.guideHeader}>
                <View>
                  <Text style={styles.sectionEyebrow}>ON THIS CHANNEL</Text>
                  <Text style={styles.sectionTitle}>Programme guide</Text>
                </View>
                <Text style={styles.countText}>
                  {guideSources.length}{" "}
                  {guideSources.length === 1 ? "guide" : "guides"}
                </Text>
              </View>
              {programmeGuide.length > 0
                ? (
                  <View style={styles.programmeList}>
                    {programmeGuide.map((programme) => {
                      const now = Date.now();
                      const current = programme.start <= now &&
                        programme.stop > now;
                      return (
                        <View key={programme.id} style={styles.programmeRow}>
                          <View style={styles.programmeTime}>
                            <Text style={styles.programmeStatus}>
                              {current ? "NOW" : "UP NEXT"}
                            </Text>
                            <Text style={styles.programmeClock}>
                              {new Date(programme.start).toLocaleTimeString(
                                [],
                                {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                },
                              )}
                            </Text>
                          </View>
                          <View style={styles.programmeInfo}>
                            <Text
                              style={styles.programmeTitle}
                              numberOfLines={1}
                            >
                              {programme.title}
                            </Text>
                            {programme.description
                              ? (
                                <Text
                                  style={styles.programmeDescription}
                                  numberOfLines={2}
                                >
                                  {programme.description}
                                </Text>
                              )
                              : null}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )
                : (
                  <Text style={styles.guideEmpty}>
                    {guideSources.length === 0
                      ? "Add an XMLTV guide source to see this channel’s schedule."
                      : "No upcoming listings match this channel. Check its tvg-id or guide channel ID."}
                  </Text>
                )}

              <View style={styles.libraryHeader}>
                <View>
                  <Text style={styles.sectionEyebrow}>QUICK ACCESS</Text>
                  <Text style={styles.sectionTitle}>Favourites</Text>
                </View>
                <Text style={styles.countText}>
                  {favoriteChannels.length}{" "}
                  {favoriteChannels.length === 1 ? "channel" : "channels"}
                </Text>
              </View>

              <FlatList
                data={favoriteChannels}
                keyExtractor={(item) => item.id}
                nestedScrollEnabled
                initialNumToRender={12}
                maxToRenderPerBatch={12}
                windowSize={5}
                style={styles.favoriteListViewport}
                contentContainerStyle={styles.channelList}
                ListEmptyComponent={
                  <Text style={styles.favoriteEmpty}>
                    Mark channels with the star to keep them here.
                  </Text>
                }
                renderItem={({ item, index }) => renderChannelRow(item, index)}
              />

              <View style={styles.libraryHeader}>
                <View>
                  <Text style={styles.sectionEyebrow}>YOUR LIBRARY</Text>
                  <Text style={styles.sectionTitle}>Channels</Text>
                </View>
                <Text style={styles.countText}>
                  {visibleChannels.length}{" "}
                  {visibleChannels.length === 1 ? "channel" : "channels"}
                </Text>
              </View>

              <View style={styles.searchBox}>
                <Text style={styles.searchIcon}>⌕</Text>
                <TextInput
                  accessibilityLabel="Search channels"
                  placeholder="Search channel names or categories"
                  placeholderTextColor={colors.subtle}
                  value={settings.search}
                  onChangeText={(search) => updateSettings({ search })}
                  style={styles.searchInput}
                  autoCapitalize="none"
                  returnKeyType="search"
                />
              </View>

              <View style={styles.channelTools}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Filter by playlist: ${
                    settings.activeSourceId === "all"
                      ? "all playlists"
                      : sources.find((source) =>
                        source.id === settings.activeSourceId
                      )?.name ?? "selected playlist"
                  }`}
                  accessibilityState={{
                    selected: settings.activeSourceId !== "all",
                  }}
                  onPress={() => setFilterPicker("playlist")}
                  style={[
                    styles.channelToolButton,
                    settings.activeSourceId !== "all" &&
                      styles.channelToolButtonActive,
                  ]}
                >
                  <Text style={styles.channelToolLabel}>PLAYLIST</Text>
                  <Text style={styles.channelToolValue} numberOfLines={1}>
                    {settings.activeSourceId === "all"
                      ? "All playlists"
                      : sources.find((source) =>
                        source.id === settings.activeSourceId
                      )?.name ?? "Selected playlist"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Sort channel names ${
                    channelSortOrder === "asc" ? "ascending" : "descending"
                  }`}
                  accessibilityHint="Activate to reverse the channel name order."
                  onPress={() =>
                    setChannelSortOrder((current) =>
                      current === "asc" ? "desc" : "asc"
                    )}
                  style={styles.channelToolButton}
                >
                  <Text style={styles.channelToolLabel}>SORT BY</Text>
                  <Text style={styles.channelToolValue}>
                    {channelSortOrder === "asc" ? "Name A–Z" : "Name Z–A"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Filter by country: ${
                    countryFilter ?? "all countries"
                  }`}
                  accessibilityState={{ selected: countryFilter !== null }}
                  onPress={() => setFilterPicker("country")}
                  style={[
                    styles.channelToolButton,
                    countryFilter !== null && styles.channelToolButtonActive,
                  ]}
                >
                  <Text style={styles.channelToolLabel}>COUNTRY</Text>
                  <Text style={styles.channelToolValue} numberOfLines={1}>
                    {countryFilter ?? "All countries"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Filter by language: ${
                    languageFilter ?? "all languages"
                  }`}
                  accessibilityState={{ selected: languageFilter !== null }}
                  onPress={() => setFilterPicker("language")}
                  style={[
                    styles.channelToolButton,
                    languageFilter !== null && styles.channelToolButtonActive,
                  ]}
                >
                  <Text style={styles.channelToolLabel}>LANGUAGE</Text>
                  <Text style={styles.channelToolValue} numberOfLines={1}>
                    {languageFilter ?? "All languages"}
                  </Text>
                </Pressable>
              </View>

              <FlatList
                data={visibleChannels}
                keyExtractor={(item) => item.id}
                nestedScrollEnabled
                initialNumToRender={20}
                maxToRenderPerBatch={20}
                windowSize={7}
                style={styles.channelListViewport}
                contentContainerStyle={styles.channelList}
                ListEmptyComponent={
                  <View style={styles.listEmpty}>
                    <Text style={styles.listEmptyTitle}>
                      {isLoading
                        ? "Loading your playlists…"
                        : allChannels.length === 0
                        ? "No channels yet"
                        : "No matching channels"}
                    </Text>
                    <Text style={styles.mutedText}>
                      {sources.length === 0
                        ? "Add a playlist URL or paste M3U content to get started."
                        : allChannels.length === 0
                        ? "Refresh your playlists or add a new source."
                        : "Try changing the search, playlist, country, or language filters."}
                    </Text>
                  </View>
                }
                renderItem={({ item, index }) => renderChannelRow(item, index)}
              />
            </View>

            <View style={[styles.sidebar, isCompact && styles.sidebarCompact]}>
              <View style={styles.sidebarHeader}>
                <View>
                  <Text style={styles.sectionEyebrow}>SOURCES</Text>
                  <Text style={styles.sidebarTitle}>Playlists</Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh playlists and guides"
                  onPress={() => void refreshSources()}
                  disabled={isLoading}
                  style={styles.refreshButton}
                >
                  <Text style={styles.refreshText}>↻</Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => selectSource("all")}
                style={({ pressed }) => [
                  styles.sourceRow,
                  settings.activeSourceId === "all" && styles.sourceRowActive,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.sourceDot} />
                <Text style={styles.sourceName}>All channels</Text>
                <Text style={styles.sourceCount}>{allChannels.length}</Text>
              </Pressable>

              {sources.map((source) => {
                const loaded = loadedSources.find((item) =>
                  item.source.id === source.id
                );
                return (
                  <View
                    key={source.id}
                    style={[
                      styles.sourceRow,
                      settings.activeSourceId === source.id &&
                      styles.sourceRowActive,
                    ]}
                  >
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        selectSource(source.id)}
                      style={styles.sourceSelect}
                    >
                      <View style={[styles.sourceDot, styles.sourceDotMuted]} />
                      <Text style={styles.sourceName} numberOfLines={1}>
                        {source.name}
                      </Text>
                      <Text style={styles.sourceCount}>
                        {loaded?.channels.length ?? "—"}
                      </Text>
                      {source.cachedAt && !source.contents
                        ? (
                          <Text style={styles.sourceHint}>
                            {`Cached ${new Date(source.cachedAt).toLocaleString()}`}
                          </Text>
                        )
                        : null}
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${source.name}`}
                      onPress={() => void removeSource(source)}
                      style={styles.removeSourceButton}
                    >
                      <Text style={styles.removeSourceText}>×</Text>
                    </Pressable>
                  </View>
                );
              })}

              {sources.length === 0
                ? (
                  <Text style={styles.sourceHint}>
                    Playlists you add will appear here.
                  </Text>
                )
                : null}

              <View style={styles.sidebarDivider} />
              <View style={styles.guideSourcesHeader}>
                <Text style={styles.tipTitle}>PROGRAMME GUIDES</Text>
                <Text style={styles.sourceCount}>{guideSources.length}</Text>
              </View>
              {guideSources.map((guide) => {
                const loaded = loadedGuides.find((item) =>
                  item.source.id === guide.id
                );
                return (
                  <View key={guide.id} style={styles.guideSourceRow}>
                    <View style={[styles.sourceDot, styles.sourceDotMuted]} />
                    <View style={styles.guideSourceInfo}>
                      <Text style={styles.sourceName} numberOfLines={1}>
                        {guide.name}
                      </Text>
                      <Text style={styles.guideSourceCount}>
                        {loaded?.programmes.length ?? "Saved"}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove guide ${guide.name}`}
                      onPress={() => void removeGuide(guide)}
                      style={styles.removeSourceButton}
                    >
                      <Text style={styles.removeSourceText}>×</Text>
                    </Pressable>
                  </View>
                );
              })}
              {guideSources.length === 0
                ? (
                  <Text style={styles.sourceHint}>
                    Add an XMLTV guide to see schedules.
                  </Text>
                )
                : null}
              <Pressable
                accessibilityRole="button"
                disabled={isLoading}
                onPress={() => {
                  setError("");
                  setNotice("");
                  setSourceType("guide");
                  setSourceModalOpen(true);
                }}
                style={({ pressed }) => [
                  styles.addGuideButton,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.addGuideButtonText}>
                  ＋ Add programme guide
                </Text>
              </Pressable>

              <View style={styles.sidebarDivider} />
              <Text style={styles.tipTitle}>STREAMING TIP</Text>
              <Text style={styles.tipCopy}>
                Playback depends on your stream provider and device. Some
                streams may not be available in every region.
              </Text>
            </View>
          </View>

          {error
            ? (
              <Text accessibilityRole="alert" style={styles.errorBanner}>
                {error}
              </Text>
            )
            : null}
          {notice ? <Text style={styles.noticeBanner}>{notice}</Text> : null}

          <Text style={styles.footer}>
            Use playlists and streams you have permission to access.
          </Text>
        </View>
      </ScrollView>

      <Modal
        visible={sourceModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSourceModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalBackdrop}
        >
          <ScrollView
            contentContainerStyle={styles.modalScroll}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.modalCard}>
              <View style={styles.modalHeading}>
                <View>
                  <Text style={styles.sectionEyebrow}>BUILD YOUR LIBRARY</Text>
                  <Text style={styles.modalTitle}>
                    {sourceType === "playlist"
                      ? "Add a playlist"
                      : "Add a programme guide"}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  onPress={() => setSourceModalOpen(false)}
                  style={styles.closeButton}
                >
                  <Text style={styles.closeText}>×</Text>
                </Pressable>
              </View>
              <Text style={styles.modalDescription}>
                {sourceType === "playlist"
                  ? "Import an M3U or M3U8 playlist from a URL, or paste its contents."
                  : "Import an XMLTV programme guide from a URL, or paste its XML."}
              </Text>

              <View style={styles.sourceTypeTabs}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: sourceType === "playlist" }}
                  onPress={() => setSourceType("playlist")}
                  style={[
                    styles.sourceTypeTab,
                    sourceType === "playlist" && styles.sourceTypeTabActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.sourceTypeTabText,
                      sourceType === "playlist" &&
                      styles.sourceTypeTabTextActive,
                    ]}
                  >
                    Playlist
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: sourceType === "guide" }}
                  onPress={() => setSourceType("guide")}
                  style={[
                    styles.sourceTypeTab,
                    sourceType === "guide" && styles.sourceTypeTabActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.sourceTypeTabText,
                      sourceType === "guide" && styles.sourceTypeTabTextActive,
                    ]}
                  >
                    Programme guide
                  </Text>
                </Pressable>
              </View>

              <Text style={styles.inputLabel}>
                {sourceType === "playlist" ? "PLAYLIST" : "GUIDE"} NAME{" "}
                <Text style={styles.optional}>(optional)</Text>
              </Text>
              <TextInput
                accessibilityLabel="Playlist name"
                value={sourceName}
                onChangeText={setSourceName}
                placeholder="e.g. My channels"
                placeholderTextColor={colors.subtle}
                style={styles.textInput}
                maxLength={80}
              />

              <Text style={styles.inputLabel}>
                {sourceType === "playlist" ? "PLAYLIST URL" : "XMLTV GUIDE URL"}
              </Text>
              <TextInput
                accessibilityLabel={sourceType === "playlist"
                  ? "Playlist URL"
                  : "XMLTV guide URL"}
                value={sourceUrl}
                onChangeText={setSourceUrl}
                placeholder={sourceType === "playlist"
                  ? "https://example.com/playlist.m3u"
                  : "https://example.com/guide.xml"}
                placeholderTextColor={colors.subtle}
                style={styles.textInput}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />

              <View style={styles.orDivider}>
                <View style={styles.dividerLine} />
                <Text style={styles.orText}>OR PASTE CONTENT</Text>
                <View style={styles.dividerLine} />
              </View>

              <TextInput
                accessibilityLabel={sourceType === "playlist"
                  ? "M3U playlist contents"
                  : "XMLTV guide contents"}
                value={sourceContents}
                onChangeText={setSourceContents}
                placeholder={sourceType === "playlist"
                  ? "#EXTM3U\n#EXTINF:-1,Channel name\nhttps://…/stream.m3u8"
                  : '<?xml version="1.0"?>\n<tv>\n  <channel id="channel.id">…</channel>\n</tv>'}
                placeholderTextColor={colors.subtle}
                style={[styles.textInput, styles.multilineInput]}
                multiline
                textAlignVertical="top"
                autoCapitalize="none"
                autoCorrect={false}
              />

              {error
                ? (
                  <Text accessibilityRole="alert" style={styles.modalError}>
                    {error}
                  </Text>
                )
                : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => void addSource()}
                disabled={isAdding}
                style={({ pressed }) => [
                  styles.modalSubmit,
                  (pressed || isAdding) && styles.pressed,
                ]}
              >
                {isAdding
                  ? <ActivityIndicator color={colors.ink} />
                  : (
                    <Text style={styles.modalSubmitText}>
                      {sourceType === "playlist"
                        ? "Import playlist"
                        : "Import programme guide"}
                    </Text>
                  )}
              </Pressable>
              <Text style={styles.privacyNote}>
                Source details, downloaded data, and settings are saved on this
                device. On web, source servers must allow browser access (CORS).
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      {filterPicker
        ? (
          <Modal
            visible
            transparent
            animationType="fade"
            onRequestClose={() => setFilterPicker(null)}
          >
            <View style={styles.filterModalBackdrop}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close filter options"
                onPress={() => setFilterPicker(null)}
                style={StyleSheet.absoluteFill}
              />
              <View style={styles.filterModalCard}>
                <View style={styles.modalHeading}>
                  <View>
                    <Text style={styles.sectionEyebrow}>CHANNEL FILTER</Text>
                    <Text style={styles.modalTitle}>
                      {filterPicker === "playlist"
                        ? "Choose a playlist"
                        : filterPicker === "country"
                        ? "Choose a country"
                        : "Choose a language"}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                    onPress={() => setFilterPicker(null)}
                    style={styles.closeButton}
                  >
                    <Text style={styles.closeText}>×</Text>
                  </Pressable>
                </View>
                <ScrollView
                  style={styles.filterOptionList}
                  keyboardShouldPersistTaps="handled"
                >
                  {filterPicker === "playlist"
                    ? (
                      <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{
                          selected: settings.activeSourceId === "all",
                        }}
                        onPress={() => {
                          selectSource("all");
                          setFilterPicker(null);
                        }}
                        style={styles.filterOptionRow}
                      >
                        <Text style={styles.filterOptionText}>
                          All playlists
                        </Text>
                        {settings.activeSourceId === "all"
                          ? <Text style={styles.filterOptionCheck}>✓</Text>
                          : null}
                      </Pressable>
                      {sources.map((source) => {
                        const selected =
                          settings.activeSourceId === source.id;
                        const channelCount =
                          loadedSources.find((loaded) =>
                            loaded.source.id === source.id
                          )?.channels.length ?? 0;
                        return (
                          <Pressable
                            key={source.id}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            onPress={() => {
                              selectSource(source.id);
                              setFilterPicker(null);
                            }}
                            style={[
                              styles.filterOptionRow,
                              selected && styles.filterOptionRowSelected,
                            ]}
                          >
                            <Text
                              style={[
                                styles.filterOptionText,
                                selected && styles.filterOptionTextSelected,
                              ]}
                            >
                              {source.name}
                            </Text>
                            <View style={styles.filterOptionMeta}>
                              <Text style={styles.filterOptionCount}>
                                {channelCount}
                              </Text>
                              {selected
                                ? (
                                  <Text style={styles.filterOptionCheck}>
                                    ✓
                                  </Text>
                                )
                                : null}
                            </View>
                          </Pressable>
                        );
                      })}
                      {sources.length === 0
                        ? (
                          <Text style={styles.filterOptionsEmpty}>
                            Add a playlist to filter channels by playlist.
                          </Text>
                        )
                        : null}
                      </>
                    )
                    : (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityState={{
                            selected: filterPicker === "country"
                              ? countryFilter === null
                              : languageFilter === null,
                          }}
                          onPress={() => {
                            if (filterPicker === "country") {
                              setCountryFilter(null);
                            } else {
                              setLanguageFilter(null);
                            }
                            setFilterPicker(null);
                          }}
                          style={styles.filterOptionRow}
                        >
                          <Text style={styles.filterOptionText}>
                            {filterPicker === "country"
                              ? "All countries"
                              : "All languages"}
                          </Text>
                          {(filterPicker === "country"
                            ? countryFilter === null
                            : languageFilter === null)
                            ? <Text style={styles.filterOptionCheck}>✓</Text>
                            : null}
                        </Pressable>
                        {(filterPicker === "country"
                          ? countryOptions
                          : languageOptions).map((option) => {
                          const selected = filterPicker === "country"
                            ? countryFilter === option
                            : languageFilter === option;
                          return (
                            <Pressable
                              key={option}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              onPress={() => {
                                if (filterPicker === "country") {
                                  setCountryFilter(option);
                                } else {
                                  setLanguageFilter(option);
                                }
                                setFilterPicker(null);
                              }}
                              style={[
                                styles.filterOptionRow,
                                selected && styles.filterOptionRowSelected,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.filterOptionText,
                                  selected &&
                                    styles.filterOptionTextSelected,
                                ]}
                              >
                                {option}
                              </Text>
                              {selected
                                ? <Text style={styles.filterOptionCheck}>✓</Text>
                                : null}
                            </Pressable>
                          );
                        })}
                        {(filterPicker === "country"
                          ? countryOptions
                          : languageOptions).length === 0
                          ? (
                            <Text style={styles.filterOptionsEmpty}>
                              No{" "}
                              {filterPicker === "country"
                                ? "country"
                                : "language"}{" "}
                              metadata is available for these channels.
                            </Text>
                          )
                          : null}
                      </>
                    )}
                </ScrollView>
              </View>
            </View>
          </Modal>
        )
        : null}
    </View>
  );
}

function createStyles(colors: IPTVColors) {
  return StyleSheet.create({
    app: { flex: 1, backgroundColor: colors.bg },
    page: { flexGrow: 1, paddingHorizontal: 22, paddingVertical: 28 },
    container: { width: "100%", maxWidth: 1180, alignSelf: "center" },
    header: {
      minHeight: 76,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 24,
    },
    brandEyebrow: {
      color: colors.muted,
      fontSize: 10,
      letterSpacing: 2,
      fontWeight: "700",
    },
    brand: {
      color: colors.ink,
      fontSize: 32,
      fontWeight: "800",
      letterSpacing: -1.5,
    },
    addButton: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 18,
      borderRadius: 12,
      backgroundColor: colors.accent,
    },
    addButtonText: { color: colors.bg, fontWeight: "800", fontSize: 14 },
    headerActions: { flexDirection: "row", alignItems: "center", gap: 9 },
    layout: { flexDirection: "row", alignItems: "flex-start", gap: 20 },
    layoutCompact: { flexDirection: "column", alignItems: "stretch" },
    mainColumn: { flex: 1, minWidth: 0 },
    playerCard: {
      width: "100%",
      aspectRatio: 16 / 9,
      overflow: "hidden",
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: "#05090d",
    },
    video: { width: "100%", height: "100%" },
    playerControls: {
      marginTop: 8,
      padding: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panel,
    },
    destinationControls: {
      padding: 10,
      marginBottom: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panelRaised,
      gap: 8,
    },
    destinationHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    destinationTitle: {
      color: colors.subtle,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1.1,
    },
    destinationOptions: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 16,
    },
    destinationOption: {
      width: 72,
      alignItems: "center",
      gap: 3,
    },
    destinationOptionLabel: {
      color: colors.ink,
      fontSize: 10,
      fontWeight: "700",
    },
    destinationNote: {
      color: colors.muted,
      fontSize: 10,
      lineHeight: 14,
    },
    playerControlRow: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "wrap",
      gap: 7,
    },
    controlButton: {
      minHeight: 36,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panelRaised,
    },
    controlButtonDisabled: { opacity: 0.42 },
    controlButtonActive: {
      borderColor: colors.accentBorder,
      backgroundColor: colors.accentDark,
    },
    controlButtonText: {
      color: colors.ink,
      fontSize: 12,
      fontWeight: "700",
    },
    primaryControlButton: {
      width: 38,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 8,
      backgroundColor: colors.accent,
    },
    primaryControlText: {
      color: colors.bg,
      fontSize: 15,
      fontWeight: "800",
    },
    playbackTime: {
      color: colors.muted,
      fontSize: 11,
      fontVariant: ["tabular-nums"],
      marginLeft: 3,
    },
    routeButton: { width: 44, height: 38 },
    castingLabel: {
      color: colors.accent,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 0.8,
    },
    controlSpacer: { flex: 1, minWidth: 4 },
    playerMenu: {
      borderTopWidth: 1,
      borderColor: colors.line,
      marginTop: 10,
      paddingTop: 10,
    },
    playerMenuTitle: {
      color: colors.subtle,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1.3,
      marginBottom: 8,
    },
    playerMenuOptions: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 7,
    },
    playerMenuOption: {
      minWidth: 48,
      minHeight: 34,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 10,
      borderRadius: 7,
      backgroundColor: colors.panelRaised,
    },
    playerMenuOptionSelected: { backgroundColor: colors.accentDark },
    playerMenuOptionText: { color: colors.muted, fontSize: 12 },
    playerMenuOptionTextSelected: {
      color: colors.accent,
      fontWeight: "700",
    },
    subtitleOption: {
      minHeight: 36,
      justifyContent: "center",
      borderRadius: 7,
      paddingHorizontal: 10,
      marginBottom: 4,
      backgroundColor: colors.panelRaised,
    },
    subtitleUnavailable: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
    },
    livePlaybackHint: {
      color: colors.muted,
      fontSize: 10,
      marginTop: 8,
    },
    playerEmpty: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      padding: 20,
      backgroundColor: colors.panelRaised,
    },
    playGlyph: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accentDark,
      marginBottom: 16,
    },
    playGlyphText: { color: colors.accent, fontSize: 17, marginLeft: 3 },
    emptyTitle: {
      color: colors.ink,
      fontSize: 17,
      fontWeight: "700",
      textAlign: "center",
    },
    emptyCopy: {
      color: colors.muted,
      fontSize: 13,
      textAlign: "center",
      marginTop: 7,
      maxWidth: 360,
    },
    nowPlaying: {
      minHeight: 96,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 16,
      borderBottomWidth: 1,
      borderColor: colors.line,
    },
    nowPlayingText: { flex: 1, minWidth: 0 },
    sectionEyebrow: {
      color: colors.accent,
      fontSize: 10,
      letterSpacing: 1.8,
      fontWeight: "800",
    },
    nowTitle: {
      color: colors.ink,
      fontSize: 21,
      fontWeight: "700",
      marginTop: 5,
    },
    mutedText: { color: colors.muted, fontSize: 12, marginTop: 4 },
    guideHeader: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      marginTop: 22,
      marginBottom: 12,
    },
    programmeList: {
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 12,
      backgroundColor: colors.panel,
      paddingHorizontal: 14,
    },
    programmeRow: {
      minHeight: 65,
      flexDirection: "row",
      alignItems: "center",
      borderBottomWidth: 1,
      borderColor: colors.line,
      paddingVertical: 10,
    },
    programmeTime: { width: 70 },
    programmeStatus: {
      color: colors.accent,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1,
    },
    programmeClock: { color: colors.muted, fontSize: 11, marginTop: 4 },
    programmeInfo: { flex: 1, minWidth: 0 },
    programmeTitle: { color: colors.ink, fontSize: 13, fontWeight: "600" },
    programmeDescription: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 15,
      marginTop: 4,
    },
    guideEmpty: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      padding: 14,
      borderRadius: 10,
      backgroundColor: colors.panel,
    },
    libraryHeader: {
      flexDirection: "row",
      alignItems: "flex-end",
      justifyContent: "space-between",
      marginTop: 26,
      marginBottom: 14,
    },
    sectionTitle: {
      color: colors.ink,
      fontSize: 23,
      fontWeight: "700",
      marginTop: 3,
    },
    countText: { color: colors.muted, fontSize: 12, paddingBottom: 4 },
    searchBox: {
      height: 46,
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 11,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panel,
      paddingHorizontal: 12,
    },
    searchIcon: {
      color: colors.muted,
      fontSize: 24,
      marginRight: 8,
      marginTop: -4,
    },
    searchInput: { flex: 1, color: colors.ink, fontSize: 14 },
    channelTools: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 9,
    },
    channelToolButton: {
      flexGrow: 1,
      flexBasis: 100,
      minWidth: 88,
      minHeight: 52,
      justifyContent: "center",
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panel,
    },
    channelToolButtonActive: {
      borderColor: colors.accentBorder,
      backgroundColor: colors.accentDark,
    },
    channelToolLabel: {
      color: colors.subtle,
      fontSize: 8,
      fontWeight: "800",
      letterSpacing: 0.8,
    },
    channelToolValue: {
      color: colors.ink,
      fontSize: 11,
      fontWeight: "700",
      marginTop: 4,
    },
    favoriteListViewport: { maxHeight: 280 },
    channelListViewport: { maxHeight: 520 },
    channelList: { paddingTop: 10 },
    favoriteEmpty: {
      color: colors.muted,
      fontSize: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    channelRow: {
      minHeight: 65,
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 5,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: "transparent",
    },
    channelRowMain: {
      flex: 1,
      minWidth: 0,
      minHeight: 63,
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: 12,
      paddingRight: 4,
      borderRadius: 11,
    },
    channelRowActive: {
      backgroundColor: colors.accentDark,
      borderColor: colors.accentBorder,
    },
    favoriteButton: {
      width: 44,
      minHeight: 54,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
    },
    favoriteGlyph: {
      color: colors.accent,
      fontSize: 24,
      lineHeight: 30,
    },
    channelIndex: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 9,
      backgroundColor: colors.panelRaised,
      marginRight: 12,
    },
    channelIndexText: { color: colors.muted, fontSize: 11, fontWeight: "700" },
    channelInfo: { flex: 1, minWidth: 0 },
    channelName: { color: colors.ink, fontSize: 14, fontWeight: "600" },
    channelMeta: { color: colors.muted, fontSize: 11, marginTop: 4 },
    channelErrorMeta: { color: colors.danger },
    playingLabel: {
      color: colors.accent,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1,
    },
    channelErrorLabel: {
      color: colors.danger,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1,
      paddingHorizontal: 5,
    },
    rowPlay: { color: colors.muted, fontSize: 12, paddingHorizontal: 5 },
    listEmpty: {
      minHeight: 120,
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      padding: 20,
      borderRadius: 12,
      backgroundColor: colors.panel,
    },
    listEmptyTitle: { color: colors.ink, fontWeight: "700", fontSize: 15 },
    sidebar: {
      width: 292,
      padding: 18,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panel,
    },
    sidebarCompact: { width: "100%" },
    sidebarHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 15,
    },
    sidebarTitle: {
      color: colors.ink,
      fontSize: 19,
      fontWeight: "700",
      marginTop: 4,
    },
    refreshButton: {
      width: 34,
      height: 34,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 9,
      backgroundColor: colors.panelRaised,
    },
    refreshText: { color: colors.accent, fontSize: 21 },
    sourceRow: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 9,
      borderRadius: 9,
      marginBottom: 4,
    },
    sourceRowActive: { backgroundColor: colors.panelRaised },
    sourceSelect: {
      flex: 1,
      minWidth: 0,
      minHeight: 42,
      flexDirection: "row",
      alignItems: "center",
    },
    sourceDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.accent,
      marginRight: 10,
    },
    sourceDotMuted: { backgroundColor: "#7b91a0" },
    sourceName: { flex: 1, color: colors.ink, fontSize: 12, fontWeight: "600" },
    sourceCount: { color: colors.muted, fontSize: 11, marginLeft: 8 },
    removeSourceButton: {
      width: 28,
      height: 34,
      justifyContent: "center",
      alignItems: "flex-end",
    },
    removeSourceText: { color: colors.muted, fontSize: 20 },
    sourceHint: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      paddingHorizontal: 8,
      paddingVertical: 10,
    },
    guideSourcesHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 8,
      marginBottom: 6,
    },
    guideSourceRow: {
      minHeight: 42,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 9,
      borderRadius: 9,
    },
    guideSourceInfo: { flex: 1, minWidth: 0 },
    guideSourceCount: { color: colors.muted, fontSize: 10, marginTop: 3 },
    addGuideButton: {
      minHeight: 40,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 9,
      marginTop: 7,
    },
    addGuideButtonText: {
      color: colors.accent,
      fontSize: 11,
      fontWeight: "700",
    },
    sidebarDivider: {
      height: 1,
      backgroundColor: colors.line,
      marginTop: 14,
      marginBottom: 18,
    },
    tipTitle: {
      color: colors.accent,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1.5,
    },
    tipCopy: {
      color: colors.muted,
      fontSize: 11,
      lineHeight: 17,
      marginTop: 8,
    },
    errorBanner: {
      color: colors.danger,
      backgroundColor: colors.dangerBg,
      padding: 12,
      borderRadius: 10,
      marginTop: 12,
      fontSize: 12,
      lineHeight: 18,
    },
    recoveryPanel: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      backgroundColor: colors.accentDark,
      padding: 12,
      borderRadius: 10,
      marginTop: 10,
    },
    recoveryText: {
      color: colors.ink,
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
    },
    retryButton: {
      borderWidth: 1,
      borderColor: colors.accent,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    retryButtonText: {
      color: colors.accent,
      fontSize: 12,
      fontWeight: "700",
    },
    noticeBanner: {
      color: colors.accent,
      backgroundColor: colors.accentDark,
      padding: 12,
      borderRadius: 10,
      marginTop: 12,
      fontSize: 12,
    },
    footer: {
      color: colors.subtle,
      textAlign: "center",
      fontSize: 10,
      marginTop: 24,
      marginBottom: 6,
    },
    pressed: { opacity: 0.76 },
    modalBackdrop: {
      flex: 1,
      justifyContent: "center",
      backgroundColor: "rgba(1, 5, 9, 0.78)",
      padding: 18,
    },
    filterModalBackdrop: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: "rgba(1, 5, 9, 0.78)",
      padding: 18,
    },
    filterModalCard: {
      width: "100%",
      maxWidth: 480,
      padding: 20,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panel,
    },
    filterOptionList: { maxHeight: 380, marginTop: 16 },
    filterOptionRow: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
      borderRadius: 9,
      marginBottom: 4,
      backgroundColor: colors.panelRaised,
    },
    filterOptionRowSelected: { backgroundColor: colors.accentDark },
    filterOptionText: { color: colors.ink, fontSize: 13 },
    filterOptionTextSelected: { color: colors.accent, fontWeight: "700" },
    filterOptionCheck: {
      color: colors.accent,
      fontSize: 15,
      fontWeight: "800",
    },
    filterOptionMeta: { flexDirection: "row", alignItems: "center", gap: 10 },
    filterOptionCount: { color: colors.muted, fontSize: 11 },
    filterOptionsEmpty: {
      color: colors.muted,
      fontSize: 12,
      lineHeight: 18,
      paddingVertical: 16,
    },
    modalScroll: {
      flexGrow: 1,
      justifyContent: "center",
      alignItems: "center",
    },
    modalCard: {
      width: "100%",
      maxWidth: 520,
      padding: 24,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.panel,
    },
    modalHeading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    modalTitle: {
      color: colors.ink,
      fontSize: 25,
      fontWeight: "700",
      marginTop: 5,
    },
    closeButton: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
      backgroundColor: colors.panelRaised,
    },
    closeText: { color: colors.muted, fontSize: 24, lineHeight: 28 },
    modalDescription: {
      color: colors.muted,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 10,
      marginBottom: 20,
    },
    sourceTypeTabs: {
      flexDirection: "row",
      gap: 8,
      padding: 4,
      borderRadius: 10,
      backgroundColor: colors.bg,
      marginBottom: 10,
    },
    sourceTypeTab: {
      flex: 1,
      minHeight: 38,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 7,
    },
    sourceTypeTabActive: { backgroundColor: colors.panelRaised },
    sourceTypeTabText: { color: colors.muted, fontSize: 12, fontWeight: "600" },
    sourceTypeTabTextActive: { color: colors.ink },
    inputLabel: {
      color: colors.muted,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1.2,
      marginBottom: 7,
      marginTop: 12,
    },
    optional: { color: colors.subtle, fontWeight: "500", letterSpacing: 0 },
    textInput: {
      minHeight: 45,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: 9,
      backgroundColor: colors.bg,
      color: colors.ink,
      paddingHorizontal: 12,
      fontSize: 13,
    },
    orDivider: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 18,
      marginBottom: 4,
    },
    dividerLine: { flex: 1, height: 1, backgroundColor: colors.line },
    orText: {
      color: colors.subtle,
      fontSize: 9,
      fontWeight: "800",
      letterSpacing: 1,
    },
    multilineInput: { minHeight: 116, maxHeight: 220, paddingTop: 11 },
    modalError: {
      color: colors.danger,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 12,
    },
    modalSubmit: {
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
      backgroundColor: colors.accent,
      marginTop: 18,
    },
    modalSubmitText: { color: colors.bg, fontSize: 14, fontWeight: "800" },
    privacyNote: {
      color: colors.subtle,
      fontSize: 10,
      lineHeight: 15,
      marginTop: 13,
      textAlign: "center",
    },
  });
}
