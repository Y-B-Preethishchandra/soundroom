import {
  CastButton,
  MediaStreamType,
  useMediaStatus,
  useRemoteMediaClient,
} from "react-native-google-cast";
import { useEffect, useRef } from "react";
import type { IPTVCastControlsProps } from "./IPTVCastControls";

function isCastableUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function buildCastCandidates(
  streamUrl: string | null | undefined,
  streamUrls?: readonly string[] | null,
): string[] {
  return [
    ...new Set(
      [streamUrl, ...(streamUrls ?? [])].filter(
        (url): url is string => typeof url === "string" && isCastableUrl(url),
      ),
    ),
  ];
}

function contentTypeForUrl(url: string): string {
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (path.endsWith(".mp4") || path.endsWith(".m4v")) return "video/mp4";
    if (path.endsWith(".mpd")) return "application/dash+xml";
    if (path.endsWith(".ts")) return "video/mp2t";
  } catch {
    // Fall back to HLS live stream MIME type for non-standard URLs.
  }
  return "application/x-mpegURL";
}

export default function IPTVCastControls({
  channelId,
  channelName,
  streamUrl,
  streamUrls,
  tintColor,
  onCastingChange,
  onError,
}: IPTVCastControlsProps) {
  const client = useRemoteMediaClient();
  const clientRef = useRef(client);
  const channelIdRef = useRef(channelId);
  const connectedRef = useRef(false);
  const previousClientRef = useRef(client);
  const loadedStreamRef = useRef<string | null>(null);
  const activeCandidateRef = useRef(0);
  const lastFailedCandidateRef = useRef(-1);
  const onCastingChangeRef = useRef(onCastingChange);
  const onErrorRef = useRef(onError);
  const mediaStatus = useMediaStatus();

  useEffect(() => {
    clientRef.current = client;
    channelIdRef.current = channelId;
    onCastingChangeRef.current = onCastingChange;
    onErrorRef.current = onError;
  }, [channelId, client, onCastingChange, onError]);

  useEffect(() => {
    if (
      !mediaStatus ||
      mediaStatus.playerState !== "idle" ||
      mediaStatus.idleReason !== "error"
    ) return;
    const candidates = buildCastCandidates(streamUrl, streamUrls);
    const currentIndex = activeCandidateRef.current;
    if (lastFailedCandidateRef.current === currentIndex) return;
    const failedUrl = candidates[currentIndex];
    const reportedUrl = mediaStatus.mediaInfo?.contentUrl;
    if (reportedUrl && failedUrl && reportedUrl !== failedUrl) return;
    lastFailedCandidateRef.current = currentIndex;
    const activeClient = client;
    const targetChannelId = channelId;
    if (!activeClient) return;

    const tryNextRuntimeCandidate = (nextIndex: number) => {
      if (
        clientRef.current !== activeClient ||
        channelIdRef.current !== targetChannelId
      ) return;
      if (nextIndex >= candidates.length) {
        loadedStreamRef.current = null;
        onCastingChangeRef.current(false);
        onErrorRef.current("The Chromecast receiver could not play this stream.");
        return;
      }
      const nextUrl = candidates[nextIndex];
      activeCandidateRef.current = nextIndex;
      void activeClient.loadMedia({
        autoplay: true,
        mediaInfo: {
          contentUrl: nextUrl,
          contentType: contentTypeForUrl(nextUrl),
          streamType: MediaStreamType.LIVE,
          metadata: { type: "generic", title: channelName ?? "Live channel" },
        },
      }).catch((error: unknown) => {
        if (
          clientRef.current !== activeClient ||
          channelIdRef.current !== targetChannelId
        ) return;
        if (nextIndex + 1 < candidates.length) {
          tryNextRuntimeCandidate(nextIndex + 1);
          return;
        }
        loadedStreamRef.current = null;
        onCastingChangeRef.current(false);
        onErrorRef.current(
          error instanceof Error
            ? `Could not start Chromecast playback: ${error.message}`
            : "Could not start Chromecast playback.",
        );
      });
    };

    tryNextRuntimeCandidate(currentIndex + 1);
  }, [channelId, channelName, client, mediaStatus, streamUrl, streamUrls]);

  useEffect(() => {
    let cancelled = false;
    if (!client) {
      if (connectedRef.current) {
        connectedRef.current = false;
        loadedStreamRef.current = null;
        onCastingChangeRef.current(false);
      }
      previousClientRef.current = null;
      return;
    }

    if (previousClientRef.current !== client) {
      loadedStreamRef.current = null;
      previousClientRef.current = client;
    }
    connectedRef.current = true;
    if (!channelId || !channelName || !streamUrl) return;

    const candidates = buildCastCandidates(streamUrl, streamUrls);
    if (candidates.length === 0) {
      loadedStreamRef.current = null;
      onCastingChangeRef.current(false);
      onErrorRef.current("Chromecast supports HTTP and HTTPS streams only.");
      return;
    }
    const streamKey = `${channelId}:${candidates.join("|")}`;
    if (loadedStreamRef.current === streamKey) return;
    loadedStreamRef.current = streamKey;
    activeCandidateRef.current = 0;
    lastFailedCandidateRef.current = -1;

    const loadCandidate = (index: number) => {
      if (cancelled || index >= candidates.length) {
        if (!cancelled) {
          loadedStreamRef.current = null;
          onCastingChangeRef.current(false);
          onErrorRef.current("Could not start Chromecast playback with the primary or fallback streams.");
        }
        return;
      }
      const candidateUrl = candidates[index];
      activeCandidateRef.current = index;
      void client.loadMedia({
        autoplay: true,
        mediaInfo: {
          contentUrl: candidateUrl,
          contentType: contentTypeForUrl(candidateUrl),
          streamType: MediaStreamType.LIVE,
          metadata: { type: "generic", title: channelName },
        },
      }).then(() => {
        if (!cancelled) {
          loadedStreamRef.current = streamKey;
          onCastingChangeRef.current(true);
        }
      }).catch((error: unknown) => {
        if (cancelled) return;
        loadedStreamRef.current = null;
        if (index + 1 < candidates.length) {
          loadCandidate(index + 1);
          return;
        }
        onCastingChangeRef.current(false);
        onErrorRef.current(
          error instanceof Error
            ? `Could not start Chromecast playback: ${error.message}`
            : "Could not start Chromecast playback.",
        );
      });
    };
    loadCandidate(0);
    return () => {
      cancelled = true;
    };
  }, [channelId, channelName, client, streamUrl, streamUrls]);

  return (
    <CastButton
      accessibilityLabel="Cast to Chromecast"
      style={{ width: 36, height: 36 }}
      tintColor={tintColor}
    />
  );
}
