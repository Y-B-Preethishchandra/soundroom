import { useEffect } from "react";
import { Text, View } from "react-native";
import type { VlcStreamPlayerProps } from "./VlcStreamPlayer.types";

export default function VlcStreamPlayer({
  uri,
  style,
  onError,
  onLoading,
  onPlaying,
}: VlcStreamPlayerProps) {
  useEffect(() => {
    onLoading(false);
    onPlaying(false);
    onError("This stream requires the native VLC player and cannot play on web.");
  }, [onError, onLoading, onPlaying, uri]);

  return (
    <View
      style={[
        style,
        {
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
        },
      ]}
    >
      <Text style={{ color: "#fff", textAlign: "center" }}>
        This stream requires the native VLC player and cannot play on web.
      </Text>
    </View>
  );
}
