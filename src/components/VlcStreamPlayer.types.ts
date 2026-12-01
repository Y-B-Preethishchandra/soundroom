import type { StyleProp, ViewStyle } from "react-native";

export type VlcStreamPlayerProps = {
  uri: string;
  paused: boolean;
  retryKey: number;
  style: StyleProp<ViewStyle>;
  onError: (message: string) => void;
  onLoading: (loading: boolean) => void;
  onPlaying: (playing: boolean) => void;
};
