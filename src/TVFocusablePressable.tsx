import { useState } from "react";
import {
  Platform,
  Pressable,
  type PressableProps,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from "react-native";

const tvFocusStyle: ViewStyle = {
  borderColor: "#D7F75A",
  borderWidth: 2,
  elevation: 8,
  transform: [{ scale: 1.02 }],
  zIndex: 2,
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
    Platform.isTV && focused ? tvFocusStyle : null,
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
