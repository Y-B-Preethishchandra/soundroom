import Slider from '@react-native-community/slider';
import { useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import GlassSurface from '../../GlassSurface';
import Pressable from '../TVFocusablePressable';
import { THEME_COLORS, type ThemeMode } from '../../theme';
import type { LrcLine, Track } from '../musicTypes';
import { formatTime, getTrackArtworkUri } from '../musicUtils';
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
  onStopPlayback,
  onRepeatChange,
  onToggleFavorite,
  abLoop,
  onSetLoopA,
  onSetLoopB,
  onClearAbLoop,
  onAddBookmark,
  onDeleteBookmark,
  lrcLines = [],
  activeLrcIndex = -1,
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
  onStopPlayback?: () => void;
  onRepeatChange: () => void;
  onToggleFavorite?: () => void;
  abLoop?: { a: number | null; b: number | null; active: boolean };
  onSetLoopA?: () => void;
  onSetLoopB?: () => void;
  onClearAbLoop?: () => void;
  onAddBookmark?: (label?: string) => void;
  onDeleteBookmark?: (id: string) => void;
  lrcLines?: LrcLine[];
  activeLrcIndex?: number;
}) {
  const [showLyrics, setShowLyrics] = useState(false);
  const bookmarkContextKey = `${track?.id ?? ''}:${visible ? '1' : '0'}`;
  const [bookmarkPromptState, setBookmarkPromptState] = useState<{
    key: string;
    open: boolean;
    draft: string;
  }>({ key: '', open: false, draft: '' });
  const bookmarkPromptOpen =
    bookmarkPromptState.key === bookmarkContextKey && bookmarkPromptState.open;
  const bookmarkLabelDraft =
    bookmarkPromptState.key === bookmarkContextKey ? bookmarkPromptState.draft : '';
  const setBookmarkPromptOpen = (updater: boolean | ((open: boolean) => boolean)) => {
    setBookmarkPromptState((prev) => {
      const currentOpen = prev.key === bookmarkContextKey ? prev.open : false;
      const currentDraft = prev.key === bookmarkContextKey ? prev.draft : '';
      const nextOpen = typeof updater === 'function' ? updater(currentOpen) : updater;
      return {
        key: bookmarkContextKey,
        open: nextOpen,
        draft: currentDraft,
      };
    });
  };
  const setBookmarkLabelDraft = (draft: string) => {
    setBookmarkPromptState((prev) => ({
      key: bookmarkContextKey,
      open: prev.key === bookmarkContextKey ? prev.open : false,
      draft,
    }));
  };
  const palette = useMemo(
    () => THEME_COLORS[isLight ? 'light' : 'dark'],
    [isLight],
  );
  const hasAnyLyrics = lrcLines.length > 0 || Boolean(track?.lyrics?.trim());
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
            {onToggleFavorite && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  track?.favorite ? 'Remove from favorites' : 'Add to favorites'
                }
                accessibilityState={{ selected: track?.favorite === true }}
                onPress={onToggleFavorite}
                style={styles.queueButton}
              >
                <Text
                  style={[
                    styles.equalizerButtonIcon,
                    track?.favorite === true && { color: colors.accent },
                  ]}
                >
                  {track?.favorite ? '♥' : '♡'}
                </Text>
              </Pressable>
            )}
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

          {(onSetLoopA || onAddBookmark || hasAnyLyrics) && (
            <ScrollView
              accessibilityLabel="Loop, bookmarks, and lyrics controls"
              contentContainerStyle={styles.filterChips}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {onSetLoopA && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Set A-B loop start"
                  onPress={onSetLoopA}
                  style={[
                    styles.filterChip,
                    abLoop?.a !== null && abLoop?.a !== undefined && styles.filterChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      abLoop?.a !== null &&
                        abLoop?.a !== undefined &&
                        styles.filterChipTextSelected,
                    ]}
                  >
                    {abLoop?.a !== null && abLoop?.a !== undefined
                      ? `A: ${formatTime(abLoop.a)}`
                      : 'Loop A'}
                  </Text>
                </Pressable>
              )}
              {onSetLoopB && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Set A-B loop end"
                  onPress={onSetLoopB}
                  style={[
                    styles.filterChip,
                    abLoop?.b !== null && abLoop?.b !== undefined && styles.filterChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      abLoop?.b !== null &&
                        abLoop?.b !== undefined &&
                        styles.filterChipTextSelected,
                    ]}
                  >
                    {abLoop?.b !== null && abLoop?.b !== undefined
                      ? `B: ${formatTime(abLoop.b)}`
                      : 'Loop B'}
                  </Text>
                </Pressable>
              )}
              {onClearAbLoop && (abLoop?.a !== null || abLoop?.b !== null) && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear A-B loop"
                  onPress={onClearAbLoop}
                  style={styles.filterChip}
                >
                  <Text style={styles.filterChipText}>Clear A-B</Text>
                </Pressable>
              )}
              {onAddBookmark && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Bookmark current timestamp"
                  accessibilityState={{ expanded: bookmarkPromptOpen }}
                  onPress={() => {
                    setBookmarkPromptOpen((open) => !open);
                    setBookmarkLabelDraft('');
                  }}
                  style={[styles.filterChip, bookmarkPromptOpen && styles.filterChipSelected]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      bookmarkPromptOpen && styles.filterChipTextSelected,
                    ]}
                  >
                    + Bookmark
                  </Text>
                </Pressable>
              )}
              {hasAnyLyrics && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: showLyrics }}
                  onPress={() => setShowLyrics((value) => !value)}
                  style={[styles.filterChip, showLyrics && styles.filterChipSelected]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      showLyrics && styles.filterChipTextSelected,
                    ]}
                  >
                    {lrcLines.length > 0 ? `Lyrics (${lrcLines.length})` : 'Lyrics'}
                  </Text>
                </Pressable>
              )}
            </ScrollView>
          )}

          {bookmarkPromptOpen && onAddBookmark && (
            <View
              style={[
                extraStyles.bookmarkInputRow,
                {
                  backgroundColor: palette.controlSurface,
                  borderColor: palette.controlBorder,
                },
              ]}
            >
              <TextInput
                accessibilityLabel="Bookmark name"
                onChangeText={setBookmarkLabelDraft}
                onSubmitEditing={() => {
                  onAddBookmark(bookmarkLabelDraft.trim() || undefined);
                  setBookmarkLabelDraft('');
                  setBookmarkPromptOpen(false);
                }}
                placeholder="Bookmark name (optional)"
                placeholderTextColor={palette.muted}
                returnKeyType="done"
                style={[extraStyles.bookmarkInput, { color: palette.primaryText }]}
                value={bookmarkLabelDraft}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  onAddBookmark(bookmarkLabelDraft.trim() || undefined);
                  setBookmarkLabelDraft('');
                  setBookmarkPromptOpen(false);
                }}
                style={[extraStyles.bookmarkSaveButton, { backgroundColor: colors.accent }]}
              >
                <Text style={[extraStyles.bookmarkSaveText, { color: palette.ink }]}>
                  SAVE {formatTime(playback.currentTime)}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setBookmarkLabelDraft('');
                  setBookmarkPromptOpen(false);
                }}
                style={extraStyles.bookmarkCancelButton}
              >
                <Text style={[extraStyles.bookmarkCancelText, { color: palette.muted }]}>×</Text>
              </Pressable>
            </View>
          )}

          {track?.bookmarks && track.bookmarks.length > 0 && (
            <ScrollView
              accessibilityLabel="Saved track bookmarks"
              contentContainerStyle={styles.filterChips}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {track.bookmarks.map((bm) => (
                <View key={bm.id} style={extraStyles.bookmarkChipWrap}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Jump to bookmark at ${formatTime(bm.position)}`}
                    onPress={() => onSeek(bm.position)}
                    style={[
                      styles.filterChip,
                      onDeleteBookmark && extraStyles.bookmarkJumpChip,
                    ]}
                  >
                    <Text style={styles.filterChipText}>
                      {bm.label === formatTime(bm.position)
                        ? bm.label
                        : `${formatTime(bm.position)} · ${bm.label}`}
                    </Text>
                  </Pressable>
                  {onDeleteBookmark && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove bookmark ${bm.label}`}
                      onPress={() => onDeleteBookmark(bm.id)}
                      style={[styles.filterChip, extraStyles.bookmarkDeleteChip]}
                    >
                      <Text style={styles.filterChipText}>×</Text>
                    </Pressable>
                  )}
                </View>
              ))}
            </ScrollView>
          )}

          {showLyrics && hasAnyLyrics && (
            <GlassSurface
              light={isLight}
              intensity={28}
              style={[extraStyles.lyricsCard, { borderColor: palette.controlBorder }]}
              contentStyle={extraStyles.lyricsContent}
            >
              <Text style={[extraStyles.lyricsHeading, { color: palette.muted }]}>
                {lrcLines.length > 0 ? 'SYNCED LYRICS (TAP LINE TO SEEK)' : 'LYRICS'}
              </Text>
              {lrcLines.length > 0 ? (
                <View style={extraStyles.lyricsLines}>
                  {lrcLines.map((line, index) => {
                    const isActive = index === activeLrcIndex;
                    return (
                      <Pressable
                        key={`${line.time}-${index}`}
                        accessibilityRole="button"
                        onPress={() => onSeek(line.time)}
                        style={[
                          extraStyles.lyricLineButton,
                          isActive && {
                            backgroundColor: palette.selectedSurface,
                            borderColor: palette.selectedBorder,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            extraStyles.lyricTime,
                            { color: isActive ? colors.accent : palette.muted },
                          ]}
                        >
                          {formatTime(line.time)}
                        </Text>
                        <Text
                          style={[
                            extraStyles.lyricText,
                            { color: isActive ? palette.primaryText : palette.secondaryText },
                            isActive && extraStyles.lyricTextActive,
                          ]}
                        >
                          {line.text}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text style={[extraStyles.plainLyrics, { color: palette.secondaryText }]}>
                  {track?.lyrics?.trim()}
                </Text>
              )}
            </GlassSurface>
          )}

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

          {onStopPlayback && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop playback"
              accessibilityHint="Stops playback and dismisses playback notifications."
              onPress={onStopPlayback}
              style={[
                extraStyles.stopButton,
                {
                  backgroundColor: palette.controlSurface,
                  borderColor: palette.controlBorder,
                },
              ]}
            >
              <Text style={[extraStyles.stopButtonText, { color: palette.primaryText }]}>
                ■ Stop playback
              </Text>
            </Pressable>
          )}

          <View style={styles.playerFooter}>
            <Text style={styles.localFileGlyph}>▣</Text>
            <Text style={styles.localFileText}>PLAYING FROM THIS DEVICE</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const extraStyles = StyleSheet.create({
  bookmarkInputRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  stopButton: {
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopButtonText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  bookmarkInput: {
    flex: 1,
    fontSize: 13,
    minHeight: 34,
  },
  bookmarkSaveButton: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookmarkSaveText: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  bookmarkCancelButton: {
    paddingHorizontal: 6,
    minHeight: 32,
    justifyContent: 'center',
  },
  bookmarkCancelText: {
    fontSize: 18,
    fontWeight: '600',
  },
  bookmarkChipWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  bookmarkJumpChip: {
    borderTopRightRadius: 0,
    borderBottomRightRadius: 0,
  },
  bookmarkDeleteChip: {
    borderTopLeftRadius: 0,
    borderBottomLeftRadius: 0,
    borderLeftWidth: 0,
    paddingHorizontal: 8,
  },
  lyricsCard: {
    width: '100%',
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 14,
  },
  lyricsContent: {
    padding: 14,
    gap: 8,
  },
  lyricsHeading: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  lyricsLines: {
    gap: 6,
  },
  lyricLineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  lyricTime: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    fontWeight: '700',
    width: 42,
  },
  lyricText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  lyricTextActive: {
    fontWeight: '800',
  },
  plainLyrics: {
    fontSize: 13,
    lineHeight: 20,
  },
});
