import type { StyleProp, ViewStyle } from "react-native";

export type VlcStreamPlayerProps = {
  uri: string;
  playbackOptions?: {
    headers?: Record<string, string>;
    referrer?: string;
    userAgent?: string;
  };
  paused: boolean;
  retryKey: number;
  style: StyleProp<ViewStyle>;
  onError: (message: string) => void;
  onLoading: (loading: boolean) => void;
  onPlaying: (playing: boolean) => void;
};
