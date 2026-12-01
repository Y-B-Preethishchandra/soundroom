import {
  CastButton,
  MediaStreamType,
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
  tintColor,
  onCastingChange,
  onError,
}: IPTVCastControlsProps) {
  const client = useRemoteMediaClient();
  const connectedRef = useRef(false);
  const previousClientRef = useRef(client);
  const loadedStreamRef = useRef<string | null>(null);
  const onCastingChangeRef = useRef(onCastingChange);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onCastingChangeRef.current = onCastingChange;
    onErrorRef.current = onError;
  }, [onCastingChange, onError]);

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
    onCastingChangeRef.current(true);
    if (!channelId || !channelName || !streamUrl) return;

    const streamKey = `${channelId}:${streamUrl}`;
    if (loadedStreamRef.current === streamKey) return;
    loadedStreamRef.current = streamKey;

    void client.loadMedia({
      autoplay: true,
      mediaInfo: {
        contentUrl: streamUrl,
        contentType: contentTypeForUrl(streamUrl),
        streamType: MediaStreamType.LIVE,
        metadata: { type: "generic", title: channelName },
      },
    }).then(() => {
      if (!cancelled) onCastingChangeRef.current(true);
    }).catch((error: unknown) => {
      if (cancelled) return;
      loadedStreamRef.current = null;
      onErrorRef.current(
        error instanceof Error
          ? `Could not start Chromecast playback: ${error.message}`
          : "Could not start Chromecast playback.",
      );
    });
    return () => {
      cancelled = true;
    };
  }, [channelId, channelName, client, streamUrl]);

  return (
    <CastButton
      accessibilityLabel="Cast to Chromecast"
      style={{ width: 36, height: 36 }}
      tintColor={tintColor}
    />
  );
}
