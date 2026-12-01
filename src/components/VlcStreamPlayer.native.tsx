import { useEffect, useMemo, useRef } from "react";
import { VLCPlayer } from "react-native-vlc-media-player";
import type { VlcStreamPlayerProps } from "./VlcStreamPlayer.types";

export default function VlcStreamPlayer({
  uri,
  paused,
  retryKey,
  style,
  onError,
  onLoading,
  onPlaying,
}: VlcStreamPlayerProps) {
  const source = useMemo(() => ({ uri }), [uri]);
  const loadingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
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
      resizeMode="contain"
      onError={() => {
        if (loadingTimer.current) clearTimeout(loadingTimer.current);
        loadingTimer.current = null;
        onLoading(false);
        onPlaying(false);
        onError("VLC could not play this stream.");
      }}
      onLoad={() => onLoading(true)}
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
