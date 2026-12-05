declare module "react-native-vlc-media-player" {
  import type { ComponentType } from "react";
  import type { StyleProp, ViewStyle } from "react-native";

  export type VlcLoadEvent = {
    audioTracks?: { id: number; name: string }[];
  };

  export const VLCPlayer: ComponentType<{
    source: {
      uri: string;
      headers?: Record<string, string>;
      initOptions?: string[];
    };
    style: StyleProp<ViewStyle>;
    paused: boolean;
    autoplay: boolean;
    resizeMode?: "contain" | "cover" | "fill";
    audioTrack?: number;
    muted?: boolean;
    volume?: number;
    onError: () => void;
    onLoad: (info?: VlcLoadEvent) => void;
    onBuffering: () => void;
    onPlaying: () => void;
    onPaused: () => void;
    onStopped: () => void;
  }>;
}
