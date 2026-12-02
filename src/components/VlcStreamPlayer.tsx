import { useEffect, useMemo } from "react";
import { Text, View } from "react-native";
import { classifyWebPlaybackError } from "../playlist";
import type { VlcStreamPlayerProps } from "./VlcStreamPlayer.types";

export default function VlcStreamPlayer({
  uri,
  style,
  onError,
  onLoading,
  onPlaying,
}: VlcStreamPlayerProps) {
  const message = useMemo(
    () =>
      classifyWebPlaybackError(uri, {
        pageProtocol:
          typeof globalThis.location?.protocol === "string"
            ? globalThis.location.protocol
            : undefined,
      }),
    [uri],
  );

  useEffect(() => {
    onLoading(false);
    onPlaying(false);
    onError(message);
  }, [message, onError, onLoading, onPlaying]);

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
        {message}
      </Text>
    </View>
  );
}
