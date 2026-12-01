import { useMemo } from "react";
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

  return (
    <VLCPlayer
      key={`${uri}:${retryKey}`}
      source={source}
      style={style}
      paused={paused}
      autoplay={!paused}
      resizeMode="contain"
      onError={() => {
        onLoading(false);
        onPlaying(false);
        onError("VLC could not play this stream.");
      }}
      onLoad={() => onLoading(false)}
      onBuffering={() => onLoading(true)}
      onPlaying={() => {
        onLoading(false);
        onPlaying(true);
      }}
      onPaused={() => onPlaying(false)}
      onStopped={() => onPlaying(false)}
    />
  );
}
