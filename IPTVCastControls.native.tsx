import {
  CastButton,
  MediaStreamType,
  useMediaStatus,
  useRemoteMediaClient,
} from "react-native-google-cast";
import { useEffect, useRef } from "react";
import type { IPTVCastControlsProps } from "./IPTVCastControls";

function contentTypeForUrl(url: string): string {
  const path = new URL(url).pathname.toLowerCase();
  if (path.endsWith(".mp4") || path.endsWith(".m4v")) return "video/mp4";
  if (path.endsWith(".mpd")) return "application/dash+xml";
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
  const connectedRef = useRef(false);
  const previousClientRef = useRef(client);
  const loadedStreamRef = useRef<string | null>(null);
  const activeCandidateRef = useRef(0);
  const onCastingChangeRef = useRef(onCastingChange);
  const onErrorRef = useRef(onError);
  const mediaStatus = useMediaStatus();
  const runtimeFallbackAttemptedRef = useRef(false);

  useEffect(() => {
    onCastingChangeRef.current = onCastingChange;
    onErrorRef.current = onError;
  }, [onCastingChange, onError]);

  useEffect(() => {
    if (
      !mediaStatus ||
      mediaStatus.playerState !== "idle" ||
      mediaStatus.idleReason !== "error"
    ) return;
    if (runtimeFallbackAttemptedRef.current) return;
    runtimeFallbackAttemptedRef.current = true;
    const candidates = [...new Set([
      streamUrl,
      ...(streamUrls ?? []).filter((url) => url && url !== streamUrl),
    ].filter((url): url is string => Boolean(url)))];
    const currentIndex = candidates.indexOf(
      mediaStatus.mediaInfo?.contentUrl ?? "",
    );
    if (currentIndex >= 0 && currentIndex + 1 < candidates.length) {
      const nextUrl = candidates[currentIndex + 1];
      void client?.loadMedia({
        autoplay: true,
        mediaInfo: {
          contentUrl: nextUrl,
          contentType: contentTypeForUrl(nextUrl),
          streamType: MediaStreamType.LIVE,
          metadata: { type: "generic", title: channelName ?? "Live channel" },
        },
      }).catch((error: unknown) => {
        onErrorRef.current(
          error instanceof Error
            ? `Could not start Chromecast playback: ${error.message}`
            : "Could not start Chromecast playback.",
        );
      });
      return;
    }
    onErrorRef.current("The Chromecast receiver could not play this stream.");
  }, [channelName, client, mediaStatus, streamUrl, streamUrls]);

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

    const candidates = [...new Set([
      streamUrl,
      ...(streamUrls ?? []).filter((url) => url && url !== streamUrl),
    ])];
    const streamKey = `${channelId}:${candidates.join("|")}`;
    if (loadedStreamRef.current === streamKey) return;
    loadedStreamRef.current = streamKey;
    activeCandidateRef.current = 0;
    runtimeFallbackAttemptedRef.current = false;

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
