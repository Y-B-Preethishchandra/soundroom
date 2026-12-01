import { useState } from "react";
import {
  Platform,
  Pressable,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";

const androidFocusStyle: ViewStyle = {
  borderColor: "#D7F75A",
  borderWidth: 2,
  elevation: 6,
  zIndex: 1,
};

export default function TVFocusablePressable({
  onBlur,
  onFocus,
  style,
  ...props
}: PressableProps) {
  const [focused, setFocused] = useState(false);

  const resolveStyle = (
    state: PressableStateCallbackType,
  ): StyleProp<ViewStyle> => [
    typeof style === "function" ? style(state) : style,
    Platform.OS === "android" && Platform.isTV && focused
      ? androidFocusStyle
      : null,
  ];

  return (
    <Pressable
      {...props}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      style={resolveStyle}
    />
  );
}
