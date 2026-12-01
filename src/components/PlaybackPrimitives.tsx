import Slider from '@react-native-community/slider';
import { useAudioTagContext } from 'react-native-audio-api';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import Pressable from '../TVFocusablePressable';
import { formatTime } from '../musicUtils';

const ART_COLORS = ['#D6F36A', '#E39C76', '#A99AE8', '#7FC9B9', '#D98CA1'];

type ArtworkStyles = {
  artwork: ViewStyle;
  artworkOrb: ViewStyle;
  artworkNote: TextStyle;
};

export function Artwork({
  seed,
  size,
  uri,
  styles,
}: {
  seed: string;
  size: number;
  uri?: string;
  styles: ArtworkStyles;
}) {
  const colorIndex = [...seed].reduce(
    (sum, character) => sum + character.charCodeAt(0),
    0,
  );
  const color = ART_COLORS[colorIndex % ART_COLORS.length];
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = Boolean(uri && failedUri !== uri);

  return (
    <View
      accessible={false}
      style={[
        styles.artwork,
        { width: size, height: size, backgroundColor: color },
      ]}
    >
      {uri && showImage ? (
        <Image
          accessibilityIgnoresInvertColors
          onError={() => setFailedUri(uri)}
          resizeMode="cover"
          source={{ uri }}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <>
          <View
            style={[
              styles.artworkOrb,
              { width: size * 0.72, height: size * 0.72 },
            ]}
          />
          <Text style={[styles.artworkNote, { fontSize: size * 0.48 }]}>♫</Text>
        </>
      )}
    </View>
  );
}

type ProgressStyles = {
  progressTrack: ViewStyle;
  progressTrackCompact?: ViewStyle;
  progressFill: ViewStyle;
  seekSlider: StyleProp<ViewStyle>;
  timeRow: ViewStyle;
  timeText: TextStyle;
};

export function ProgressBar({
  currentTime,
  duration,
  onSeek,
  compact = false,
  draggable = false,
  styles,
}: {
  currentTime: number;
  duration: number;
  onSeek: (position: number) => void;
  compact?: boolean;
  draggable?: boolean;
  styles: ProgressStyles;
}) {
  const [width, setWidth] = useState(0);
  const progress = duration > 0 ? Math.min(currentTime / duration, 1) : 0;

  return (
    <View>
      {draggable ? (
        <Slider
          accessibilityLabel="Playback position"
          disabled={duration <= 0}
          maximumTrackTintColor={styles.progressTrack.backgroundColor as string}
          maximumValue={Math.max(duration, 1)}
          minimumTrackTintColor={styles.progressFill.backgroundColor as string}
          minimumValue={0}
          onSlidingComplete={onSeek}
          style={styles.seekSlider}
          value={Math.min(currentTime, duration)}
        />
      ) : (
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Playback position"
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onPress={(event) => {
            if (width > 0 && duration > 0) {
              onSeek((event.nativeEvent.locationX / width) * duration);
            }
          }}
          style={[
            styles.progressTrack,
            compact ? styles.progressTrackCompact : undefined,
          ]}
        >
          <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
        </Pressable>
      )}
      {!compact && (
        <View style={styles.timeRow}>
          <Text style={styles.timeText}>{formatTime(currentTime)}</Text>
          <Text style={styles.timeText}>{formatTime(duration)}</Text>
        </View>
      )}
    </View>
  );
}

export function AudioStatusBridge({
  trackId,
  onStatus,
}: {
  trackId: string;
  onStatus: (
    trackId: string,
    status: { currentTime: number; duration: number; playing: boolean },
  ) => void;
}) {
  const { currentTime, duration, playbackState } = useAudioTagContext();
  const playing = playbackState === 'playing' || playbackState === 'buffering';
  const onStatusRef = useRef(onStatus);

  useEffect(() => {
    onStatusRef.current = onStatus;
  }, [onStatus]);

  useEffect(() => {
    onStatusRef.current(trackId, { currentTime, duration, playing });
  }, [currentTime, duration, playing, trackId]);

  return null;
}

type QueueDragStyles = {
  queueDragHandle: ViewStyle;
  queueDragGlyph: TextStyle;
};

export function QueueDragHandle({
  id,
  index,
  title,
  onMove,
  onDragStateChange,
  styles,
}: {
  id: string;
  index: number;
  title: string;
  onMove: (trackId: string, targetIndex: number) => void;
  onDragStateChange: (trackId: string | null) => void;
  styles: QueueDragStyles;
}) {
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => onDragStateChange(id),
        onPanResponderRelease: (_, gesture) => {
          onMove(id, Math.max(0, index + Math.round(gesture.dy / 65)));
          onDragStateChange(null);
        },
        onPanResponderTerminate: () => onDragStateChange(null),
        onPanResponderTerminationRequest: () => false,
      }),
    [id, index, onDragStateChange, onMove],
  );

  return (
    <View
      {...panResponder.panHandlers}
      accessibilityRole="button"
      accessibilityLabel={`Drag ${title} to reorder`}
      accessibilityHint="Touch and hold, then drag up or down to change the queue order."
      onAccessibilityAction={(event) => {
        const direction = event.nativeEvent.actionName === 'decrement' ? -1 : 1;
        onMove(id, index + direction);
      }}
      accessibilityActions={[
        { name: 'decrement', label: 'Move up' },
        { name: 'increment', label: 'Move down' },
      ]}
      style={styles.queueDragHandle}
    >
      <Text style={styles.queueDragGlyph}>⠿</Text>
    </View>
  );
}
