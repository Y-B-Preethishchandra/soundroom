declare module "react-native-vlc-media-player" {
  import type { ComponentType } from "react";
  import type { StyleProp, ViewStyle } from "react-native";

  export const VLCPlayer: ComponentType<{
    source: {
      uri: string;
      headers?: Record<string, string>;
      initOptions?: string[];
    };
    style: StyleProp<ViewStyle>;
    paused: boolean;
    autoplay: boolean;
    resizeMode: "contain";
    onError: () => void;
    onLoad: () => void;
    onBuffering: () => void;
    onPlaying: () => void;
    onPaused: () => void;
    onStopped: () => void;
  }>;
}
