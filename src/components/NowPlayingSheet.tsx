import Slider from '@react-native-community/slider';
import {
  Modal,
  Platform,
  ScrollView,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import GlassSurface from '../../GlassSurface';
import Pressable from '../TVFocusablePressable';
import type { ThemeMode } from '../../theme';
import type { Track } from '../musicTypes';
import { getTrackArtworkUri } from '../musicUtils';
import { Artwork, ProgressBar } from './PlaybackPrimitives';

type NowPlayingStyles = {
  playerScreen: ViewStyle;
  playerTopBar: ViewStyle;
  closePlayer: TextStyle;
  playerTopCopy: ViewStyle;
  eyebrow: TextStyle;
  playerTopTitle: TextStyle;
  playerTopActions: ViewStyle;
  queueButton: ViewStyle;
  equalizerButtonIcon: TextStyle;
  queueButtonCount: TextStyle;
  equalizerButton: ViewStyle;
  playerContent: ViewStyle;
  artworkFrameContent: ViewStyle;
  artworkFrame: ViewStyle;
  nowPlayingInfo: ViewStyle;
  nowPlayingTitle: TextStyle;
  nowPlayingArtist: TextStyle;
  playerProgress: ViewStyle;
  progressGlass: ViewStyle;
  volumeControl: ViewStyle;
  volumeIcon: TextStyle;
  volumeSlider: ViewStyle;
  volumeValue: TextStyle;
  filterChips: ViewStyle;
  filterChip: ViewStyle;
  filterChipSelected: ViewStyle;
  filterChipText: TextStyle;
  filterChipTextSelected: TextStyle;
  controls: ViewStyle;
  controlsGlass: ViewStyle;
  sideControl: ViewStyle;
  controlGlyph: TextStyle;
  selectedControl: TextStyle;
  skipButton: ViewStyle;
  skipGlyph: TextStyle;
  mainPlayButton: ViewStyle;
  mainPlayGlyph: TextStyle;
  playerFooter: ViewStyle;
  localFileGlyph: TextStyle;
  localFileText: TextStyle;
  progressTrack: ViewStyle;
  progressFill: ViewStyle;
  seekSlider: ViewStyle;
  timeRow: ViewStyle;
  timeText: TextStyle;
  artwork: ViewStyle;
  artworkOrb: ViewStyle;
  artworkNote: TextStyle;
};

export function NowPlayingSheet({
  visible,
  track,
  theme,
  isLight,
  colors,
  styles,
  artworkSize,
  playerTheme,
  playback,
  playbackSpeed,
  playerVolume,
  isShuffling,
  isRepeating,
  isRepeatAll,
  sleepTimerEndsAt,
  sleepTimerRemainingMinutes,
  playbackQueueLength,
  equalizerLoaded,
  onClose,
  onOpenSleepTimer,
  onOpenQueue,
  onOpenEqualizer,
  onSeek,
  onVolumeChange,
  onPlaybackSpeedChange,
  onToggleShuffle,
  onPrevious,
  onPreviousPressIn,
  onPreviousLongPress,
  onNext,
  onNextPressIn,
  onNextLongPress,
  onPressOut,
  onTogglePlayback,
  onRepeatChange,
}: {
  visible: boolean;
  track: Track | null;
  theme: ThemeMode;
  isLight: boolean;
  colors: {
    accent: string;
    border: string;
  };
  styles: NowPlayingStyles;
  artworkSize: number;
  playerTheme: 'lime' | 'violet' | 'sunset' | 'ocean';
  playback: { currentTime: number; duration: number; playing: boolean };
  playbackSpeed: number;
  playerVolume: number;
  isShuffling: boolean;
  isRepeating: boolean;
  isRepeatAll: boolean;
  sleepTimerEndsAt: number | null;
  sleepTimerRemainingMinutes: number;
  playbackQueueLength: number;
  equalizerLoaded: boolean;
  onClose: () => void;
  onOpenSleepTimer: () => void;
  onOpenQueue: () => void;
  onOpenEqualizer: () => void;
  onSeek: (position: number) => void;
  onVolumeChange: (value: number) => void;
  onPlaybackSpeedChange: (speed: number) => void;
  onToggleShuffle: () => void;
  onPrevious: () => void;
  onPreviousPressIn: () => void;
  onPreviousLongPress: () => void;
  onNext: () => void;
  onNextPressIn: () => void;
  onNextLongPress: () => void;
  onPressOut: () => void;
  onTogglePlayback: () => void;
  onRepeatChange: () => void;
}) {
  const playerThemes = {
    lime: '#D6F36A',
    violet: '#A99AE8',
    sunset: '#E39C76',
    ocean: '#7FC9B9',
  };

  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="fullScreen"
      visible={visible && track !== null}
    >
      <SafeAreaView
        style={[
          styles.playerScreen,
          { borderTopColor: playerThemes[playerTheme], borderTopWidth: 2 },
        ]}
      >
        <View style={styles.playerTopBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to library"
            onPress={onClose}
            hitSlop={12}
          >
            <Text style={styles.closePlayer}>‹</Text>
          </Pressable>
          <View style={styles.playerTopCopy}>
            <Text style={styles.eyebrow}>NOW PLAYING</Text>
            <Text style={styles.playerTopTitle}>FROM YOUR LIBRARY</Text>
          </View>
          <View style={styles.playerTopActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={sleepTimerEndsAt ? 'Change sleep timer' : 'Set sleep timer'}
              onPress={onOpenSleepTimer}
              style={styles.queueButton}
            >
              <Text style={styles.equalizerButtonIcon}>{sleepTimerEndsAt ? '◷' : '○'}</Text>
              {sleepTimerEndsAt && (
                <Text style={styles.queueButtonCount}>{sleepTimerRemainingMinutes}</Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open queue, ${playbackQueueLength} songs`}
              onPress={onOpenQueue}
              style={styles.queueButton}
            >
              <Text style={styles.equalizerButtonIcon}>☷</Text>
              <Text style={styles.queueButtonCount}>{playbackQueueLength}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                Platform.OS === 'web'
                  ? 'Equalizer is unavailable in the web player'
                  : 'Open equalizer'
              }
              accessibilityState={{ disabled: !equalizerLoaded }}
              disabled={!equalizerLoaded}
              onPress={onOpenEqualizer}
              style={styles.equalizerButton}
            >
              <Text style={styles.equalizerButtonIcon}>♫</Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.playerContent}
          showsVerticalScrollIndicator={false}
        >
          {track && (
            <GlassSurface
              light={isLight}
              contentStyle={styles.artworkFrameContent}
              intensity={30}
              style={styles.artworkFrame}
            >
              <Artwork
                seed={track.id}
                size={artworkSize - 18}
                uri={getTrackArtworkUri(track)}
                styles={styles}
              />
            </GlassSurface>
          )}
          <View style={styles.nowPlayingInfo}>
            <Text numberOfLines={2} style={styles.nowPlayingTitle}>
              {track?.title}
            </Text>
            <Text numberOfLines={1} style={styles.nowPlayingArtist}>
              {track?.artist}
            </Text>
          </View>

          <GlassSurface
            light={isLight}
            contentStyle={styles.playerProgress}
            intensity={26}
            style={styles.progressGlass}
          >
            <ProgressBar
              currentTime={playback.currentTime}
              duration={playback.duration}
              draggable
              onSeek={onSeek}
              styles={styles}
            />
          </GlassSurface>
          <View style={styles.volumeControl}>
            <Text style={styles.volumeIcon}>−</Text>
            <Slider
              accessibilityLabel={
                Platform.OS === 'web' ? 'Playback volume' : 'System media volume'
              }
              maximumTrackTintColor={colors.border}
              maximumValue={1}
              minimumTrackTintColor={colors.accent}
              minimumValue={0}
              onValueChange={onVolumeChange}
              style={styles.volumeSlider}
              value={playerVolume}
            />
            <Text style={styles.volumeValue}>{Math.round(playerVolume * 100)}%</Text>
          </View>
          <ScrollView
            accessibilityLabel="Playback speed"
            contentContainerStyle={styles.filterChips}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            {[0.75, 1, 1.25, 1.5, 2].map((speed) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: playbackSpeed === speed }}
                key={speed}
                onPress={() => onPlaybackSpeedChange(speed)}
                style={[
                  styles.filterChip,
                  playbackSpeed === speed && styles.filterChipSelected,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    playbackSpeed === speed && styles.filterChipTextSelected,
                  ]}
                >
                  {speed}x
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <GlassSurface
            light={isLight}
            contentStyle={styles.controls}
            intensity={30}
            style={styles.controlsGlass}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle shuffle"
              accessibilityState={{ checked: isShuffling }}
              onPress={onToggleShuffle}
              style={styles.sideControl}
            >
              <Text style={[styles.controlGlyph, isShuffling && styles.selectedControl]}>
                ⤨
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous song"
              accessibilityHint="Hold to rewind the current song."
              onPressIn={onPreviousPressIn}
              onLongPress={onPreviousLongPress}
              onPressOut={onPressOut}
              onPress={() => {
                onPrevious();
              }}
              style={styles.skipButton}
            >
              <Text style={styles.skipGlyph}>|◀</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={playback.playing ? 'Pause' : 'Play'}
              onPress={onTogglePlayback}
              style={styles.mainPlayButton}
            >
              <Text style={styles.mainPlayGlyph}>
                {playback.playing ? 'Ⅱ' : '▶'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next song"
              accessibilityHint="Hold to fast-forward the current song."
              onPressIn={onNextPressIn}
              onLongPress={onNextLongPress}
              onPressOut={onPressOut}
              onPress={onNext}
              style={styles.skipButton}
            >
              <Text style={styles.skipGlyph}>▶|</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isRepeating
                  ? 'Repeat one; press for repeat all'
                  : isRepeatAll
                    ? 'Repeat all; press to turn repeat off'
                    : 'Repeat off; press for repeat one'
              }
              onPress={onRepeatChange}
              style={styles.sideControl}
            >
              <Text
                style={[
                  styles.controlGlyph,
                  (isRepeating || isRepeatAll) && styles.selectedControl,
                ]}
              >
                {isRepeating ? '↻1' : isRepeatAll ? '↻∞' : '↻'}
              </Text>
            </Pressable>
          </GlassSurface>

          <View style={styles.playerFooter}>
            <Text style={styles.localFileGlyph}>▣</Text>
            <Text style={styles.localFileText}>PLAYING FROM THIS DEVICE</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
