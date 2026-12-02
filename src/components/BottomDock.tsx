import {
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import GlassSurface from '../../GlassSurface';
import Pressable from '../TVFocusablePressable';
import type { BrowseMode, Track } from '../musicTypes';
import { getTrackArtworkUri } from '../musicUtils';
import { DockIcon, type DockIconName } from './DockIcon';
import { Artwork, ProgressBar } from './PlaybackPrimitives';

type BottomDockStyles = {
  bottomDock: ViewStyle;
  dockContent: ViewStyle;
  miniPlayerGlass: ViewStyle;
  miniPlayerContent: ViewStyle;
  miniPlayer: ViewStyle;
  miniInfo: ViewStyle;
  miniTitle: TextStyle;
  miniArtist: TextStyle;
  miniSkipButton: ViewStyle;
  miniSkipGlyph: TextStyle;
  miniPlayButton: ViewStyle;
  browseMenu: ViewStyle;
  browseMenuContent: ViewStyle;
  addMenuOption: ViewStyle;
  browseTabSelected: ViewStyle;
  addMenuOptionText: TextStyle;
  browseTabTextSelected: TextStyle;
  navigationBar: ViewStyle;
  navigationBarContent: ViewStyle;
  browseTab: ViewStyle;
  browseTabText: TextStyle;
  progressTrack: ViewStyle;
  progressTrackCompact: ViewStyle;
  progressFill: ViewStyle;
  seekSlider: ViewStyle;
  timeRow: ViewStyle;
  timeText: TextStyle;
  artwork: ViewStyle;
  artworkOrb: ViewStyle;
  artworkNote: TextStyle;
};

type BrowseItem = {
  id: BrowseMode;
  label: string;
  icon: DockIconName;
};

export function BottomDock({
  bottomInset,
  currentTrack,
  playback,
  isLight,
  colors,
  styles,
  blurTarget,
  browseMenuOpen,
  browseModes,
  browseMode,
  activeBrowseMode,
  isIptvTab,
  isSettingsOpen,
  onOpenPlayer,
  onSeek,
  onPrevious,
  onPreviousPressIn,
  onPreviousLongPress,
  onPreviousPressOut,
  onTogglePlayback,
  onStopPlayback,
  onNext,
  onNextPressIn,
  onNextLongPress,
  onNextPressOut,
  onSelectBrowseMode,
  onOpenPlaylists,
  onOpenSettings,
  onOpenIptv,
  onToggleBrowseMenu,
}: {
  bottomInset: number;
  currentTrack: Track | null;
  playback: { currentTime: number; duration: number; playing: boolean };
  isLight: boolean;
  colors: {
    ink: string;
    accent: string;
    secondaryText: string;
    dockText: string;
    dockSelectedText: string;
  };
  styles: BottomDockStyles;
  blurTarget: Parameters<typeof GlassSurface>[0]['blurTarget'];
  browseMenuOpen: boolean;
  browseModes: BrowseItem[];
  browseMode: BrowseMode;
  activeBrowseMode: BrowseItem;
  isIptvTab: boolean;
  isSettingsOpen: boolean;
  onOpenPlayer: () => void;
  onSeek: (position: number) => void;
  onPrevious: (event: { stopPropagation: () => void }) => void;
  onPreviousPressIn: (event: { stopPropagation: () => void }) => void;
  onPreviousLongPress: (event: { stopPropagation: () => void }) => void;
  onPreviousPressOut: () => void;
  onTogglePlayback: (event: { stopPropagation: () => void }) => void;
  onStopPlayback?: (event: { stopPropagation: () => void }) => void;
  onNext: (event: { stopPropagation: () => void }) => void;
  onNextPressIn: (event: { stopPropagation: () => void }) => void;
  onNextLongPress: (event: { stopPropagation: () => void }) => void;
  onNextPressOut: () => void;
  onSelectBrowseMode: (mode: BrowseMode) => void;
  onOpenPlaylists: () => void;
  onOpenSettings: () => void;
  onOpenIptv: () => void;
  onToggleBrowseMenu: () => void;
}) {
  const isBrowseSelected =
    !isIptvTab && !isSettingsOpen && browseMode !== 'playlists';
  const isPlaylistsSelected =
    !isIptvTab && !isSettingsOpen && browseMode === 'playlists';

  return (
    <View style={styles.bottomDock}>
      <View
        style={[
          styles.dockContent,
          { paddingBottom: Math.max(bottomInset, 14) },
        ]}
      >
        {currentTrack && (
          <GlassSurface
            blurTarget={blurTarget}
            light={isLight}
            contentStyle={styles.miniPlayerContent}
            intensity={35}
            style={styles.miniPlayerGlass}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open player for ${currentTrack.title}`}
              onPress={onOpenPlayer}
              style={styles.miniPlayer}
            >
              <Artwork
                seed={currentTrack.id}
                size={44}
                uri={getTrackArtworkUri(currentTrack)}
                styles={styles}
              />
              <View style={styles.miniInfo}>
                <Text numberOfLines={1} style={styles.miniTitle}>
                  {currentTrack.title}
                </Text>
                <Text numberOfLines={1} style={styles.miniArtist}>
                  {currentTrack.artist}
                </Text>
                <ProgressBar
                  compact
                  currentTime={playback.currentTime}
                  duration={playback.duration}
                  onSeek={onSeek}
                  styles={styles}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous song"
                accessibilityHint="Hold to rewind the current song."
                onPressIn={onPreviousPressIn}
                onLongPress={onPreviousLongPress}
                onPressOut={onPreviousPressOut}
                onPress={onPrevious}
                hitSlop={8}
                style={styles.miniSkipButton}
              >
                <Text style={styles.miniSkipGlyph}>|◀</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={playback.playing ? 'Pause' : 'Play'}
                onPress={onTogglePlayback}
                hitSlop={12}
                style={styles.miniPlayButton}
              >
                <DockIcon
                  name={playback.playing ? 'pause' : 'play'}
                  color={colors.ink}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next song"
                accessibilityHint="Hold to fast-forward the current song."
                onPressIn={onNextPressIn}
                onLongPress={onNextLongPress}
                onPressOut={onNextPressOut}
                onPress={onNext}
                hitSlop={8}
                style={styles.miniSkipButton}
              >
                <Text style={styles.miniSkipGlyph}>▶|</Text>
              </Pressable>
              {onStopPlayback && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop playback"
                  accessibilityHint="Stops playback and hides the playback notification."
                  onPress={onStopPlayback}
                  hitSlop={8}
                  style={styles.miniSkipButton}
                >
                  <Text style={styles.miniSkipGlyph}>■</Text>
                </Pressable>
              )}
            </Pressable>
          </GlassSurface>
        )}
        {browseMenuOpen && (
          <GlassSurface
            blurTarget={blurTarget}
            light={isLight}
            contentStyle={styles.browseMenuContent}
            intensity={78}
            style={styles.browseMenu}
          >
            {browseModes.map((mode) => {
              const selected = browseMode === mode.id;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={mode.label}
                  accessibilityState={{ selected }}
                  key={mode.id}
                  onPress={() => onSelectBrowseMode(mode.id)}
                  style={[
                    styles.addMenuOption,
                    selected && styles.browseTabSelected,
                  ]}
                >
                  <DockIcon
                    name={mode.icon}
                    color={selected ? colors.accent : colors.secondaryText}
                  />
                  <Text
                    style={[
                      styles.addMenuOptionText,
                      selected && styles.browseTabTextSelected,
                    ]}
                  >
                    {mode.label}
                  </Text>
                </Pressable>
              );
            })}
          </GlassSurface>
        )}
        <GlassSurface
          blurTarget={blurTarget}
          light={isLight}
          contentStyle={styles.navigationBarContent}
          intensity={78}
          style={styles.navigationBar}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Browse categories, current category ${activeBrowseMode.label}`}
            accessibilityState={{ expanded: browseMenuOpen }}
            onPress={onToggleBrowseMenu}
            style={[
              styles.browseTab,
              isBrowseSelected && styles.browseTabSelected,
            ]}
          >
            <DockIcon
              name={activeBrowseMode.icon}
              color={
                isBrowseSelected
                  ? colors.dockSelectedText
                  : colors.dockText
              }
            />
            <Text
              numberOfLines={1}
              style={[
                styles.browseTabText,
                isBrowseSelected && styles.browseTabTextSelected,
              ]}
            >
              {isBrowseSelected ? activeBrowseMode.label : 'Browse'}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Playlists"
            accessibilityState={{ selected: isPlaylistsSelected }}
            onPress={onOpenPlaylists}
            style={[
              styles.browseTab,
              isPlaylistsSelected && styles.browseTabSelected,
            ]}
          >
            <DockIcon
              name="playlists"
              color={
                isPlaylistsSelected
                  ? colors.dockSelectedText
                  : colors.dockText
              }
            />
            <Text
              numberOfLines={1}
              style={[
                styles.browseTabText,
                isPlaylistsSelected && styles.browseTabTextSelected,
              ]}
            >
              Playlists
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            accessibilityState={{ selected: isSettingsOpen }}
            onPress={onOpenSettings}
            style={[
              styles.browseTab,
              !isIptvTab && isSettingsOpen && styles.browseTabSelected,
            ]}
          >
            <DockIcon
              name="settings"
              color={
                !isIptvTab && isSettingsOpen
                  ? colors.dockSelectedText
                  : colors.dockText
              }
            />
            <Text
              numberOfLines={1}
              style={[
                styles.browseTabText,
                !isIptvTab && isSettingsOpen && styles.browseTabTextSelected,
              ]}
            >
              Settings
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="IPTV"
            accessibilityState={{ selected: isIptvTab }}
            onPress={onOpenIptv}
            style={[
              styles.browseTab,
              isIptvTab && styles.browseTabSelected,
            ]}
          >
            <Text
              style={[
                styles.browseTabText,
                isIptvTab && styles.browseTabTextSelected,
              ]}
            >
              IPTV
            </Text>
          </Pressable>
        </GlassSurface>
      </View>
    </View>
  );
}
