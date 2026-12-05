import { useEffect, useMemo, useRef } from "react";
import { VLCPlayer } from "react-native-vlc-media-player";
import type { VlcStreamPlayerProps } from "./VlcStreamPlayer.types";

export default function VlcStreamPlayer({
  uri,
  playbackOptions,
  paused,
  retryKey,
  resizeMode = "contain",
  selectedAudioTrackId,
  muted,
  volume,
  style,
  onError,
  onLoading,
  onPlaying,
  onAudioTracksLoaded,
}: VlcStreamPlayerProps) {
  const source = useMemo(() => {
    const headers = { ...(playbackOptions?.headers ?? {}) };
    if (playbackOptions?.referrer) headers.Referer = playbackOptions.referrer;
    if (playbackOptions?.userAgent) headers["User-Agent"] = playbackOptions.userAgent;
    const initOptions = [
      ...(playbackOptions?.referrer
        ? [`--http-referrer=${playbackOptions.referrer}`]
        : []),
      ...(playbackOptions?.userAgent
        ? [`--http-user-agent=${playbackOptions.userAgent}`]
        : []),
    ];
    return {
      uri,
      headers,
      ...(initOptions.length > 0 ? { initOptions } : {}),
    };
  }, [playbackOptions, uri]);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const terminalAttemptRef = useRef(false);

  useEffect(() => {
    terminalAttemptRef.current = false;
    if (paused) {
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
      loadingTimer.current = null;
      onLoading(false);
      return;
    }
    onLoading(true);
    if (loadingTimer.current) clearTimeout(loadingTimer.current);
    loadingTimer.current = setTimeout(() => {
      loadingTimer.current = null;
      if (terminalAttemptRef.current) return;
      terminalAttemptRef.current = true;
      onError("VLC timed out while opening this stream.");
    }, 15_000);
    return () => {
      if (loadingTimer.current) clearTimeout(loadingTimer.current);
      loadingTimer.current = null;
    };
  }, [onError, onLoading, paused, retryKey, uri]);

  return (
    <VLCPlayer
      key={`${uri}:${retryKey}`}
      source={source}
      style={style}
      paused={paused}
      autoplay={!paused}
      resizeMode={resizeMode}
      audioTrack={selectedAudioTrackId}
      muted={muted}
      volume={volume}
      onError={() => {
        if (loadingTimer.current) clearTimeout(loadingTimer.current);
        loadingTimer.current = null;
        if (terminalAttemptRef.current) return;
        terminalAttemptRef.current = true;
        onLoading(false);
        onPlaying(false);
        onError("VLC could not play this stream.");
      }}
      onLoad={(info) => {
        onLoading(true);
        if (onAudioTracksLoaded) {
          onAudioTracksLoaded(info?.audioTracks ?? []);
        }
      }}
      onBuffering={() => onLoading(true)}
      onPlaying={() => {
        if (loadingTimer.current) clearTimeout(loadingTimer.current);
        loadingTimer.current = null;
        onLoading(false);
        onPlaying(true);
      }}
      onPaused={() => {
        onLoading(false);
        onPlaying(false);
      }}
      onStopped={() => {
        onLoading(false);
        onPlaying(false);
      }}
    />
  );
}
