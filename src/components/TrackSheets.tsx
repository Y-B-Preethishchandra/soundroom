import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import Pressable from '../TVFocusablePressable';
import type { Track } from '../musicTypes';

type SheetStyles = {
  detailsBackdrop: ViewStyle;
  detailsSheet: ViewStyle;
  trackOptionsSheet: ViewStyle;
  detailsHeader: ViewStyle;
  detailsHeading: ViewStyle;
  eyebrow: TextStyle;
  detailsTitle: TextStyle;
  detailsClose: TextStyle;
  detailsList: ViewStyle;
  metadataRow: ViewStyle;
  metadataLabel: TextStyle;
  metadataValue: TextStyle;
  trackOptionsList: ViewStyle;
  trackOption: ViewStyle;
  buttonPressed: ViewStyle;
  trackOptionDestructive: ViewStyle;
  trackOptionText: TextStyle;
  trackOptionDestructiveText: TextStyle;
  buttonDisabled: ViewStyle;
};

type DetailsProps = {
  track: Track | null;
  styles: SheetStyles;
  onClose: () => void;
  formatMetadataValue: (first: string, second: string) => number;
};

export function TrackDetailsSheet({
  track,
  styles,
  onClose,
  formatMetadataValue,
}: DetailsProps) {
  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={track !== null}
    >
      <View style={styles.detailsBackdrop}>
        <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
        <SafeAreaView style={styles.detailsSheet}>
          <View style={styles.detailsHeader}>
            <View style={styles.detailsHeading}>
              <Text style={styles.eyebrow}>TRACK INFORMATION</Text>
              <Text numberOfLines={1} style={styles.detailsTitle}>{track?.title}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close song details"
              onPress={onClose}
              hitSlop={10}
            >
              <Text style={styles.detailsClose}>×</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.detailsList} showsVerticalScrollIndicator={false}>
            {Object.entries(track?.metadata ?? {})
              .sort(([first], [second]) =>
                first === 'Title' ? -1 : second === 'Title' ? 1 :
                  first === 'Artist' ? -1 : second === 'Artist' ? 1 :
                    formatMetadataValue(first, second),
              )
              .map(([field, value]) => (
                <View key={field} style={styles.metadataRow}>
                  <Text style={styles.metadataLabel}>{field}</Text>
                  <Text selectable style={styles.metadataValue}>{value}</Text>
                </View>
              ))}
            {(track?.lyrics || track?.metadata?.Lyrics) && (
              <View style={styles.metadataRow}>
                <Text style={styles.metadataLabel}>Lyrics</Text>
                <Text selectable style={styles.metadataValue}>
                  {track.lyrics ?? track.metadata?.Lyrics}
                </Text>
              </View>
            )}
            {track?.aiAnalyzedAt !== undefined && (
              <View style={styles.metadataRow}>
                <Text style={styles.metadataLabel}>AI tags</Text>
                <Text selectable style={styles.metadataValue}>
                  {track.aiError
                    ? 'Could not analyze this audio file.'
                    : track.aiTags?.length
                      ? track.aiTags.map(({ category, label }) => `${category}: ${label}`).join(' · ')
                      : 'No confident tags found.'}
                </Text>
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function TrackOptionsSheet({
  track,
  playlistsReady,
  styles,
  onClose,
  onRestore,
  onAddToQueue,
  onPlayNext,
  onToggleFavorite,
  onOpenBookmarks,
  onManagePlaylists,
  onEditMetadata,
  onViewDetails,
  onChangeArtwork,
  onClearArtwork,
  onRemove,
}: {
  track: Track | null;
  playlistsReady: boolean;
  styles: SheetStyles;
  onClose: () => void;
  onRestore: () => void;
  onAddToQueue: () => void;
  onPlayNext?: () => void;
  onToggleFavorite?: () => void;
  onOpenBookmarks?: () => void;
  onManagePlaylists: () => void;
  onEditMetadata: () => void;
  onViewDetails: () => void;
  onChangeArtwork: () => void;
  onClearArtwork: () => void;
  onRemove: () => void;
}) {
  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={track !== null}
    >
      <View style={styles.detailsBackdrop}>
        <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
        <SafeAreaView style={[styles.detailsSheet, styles.trackOptionsSheet]}>
          <View style={styles.detailsHeader}>
            <View style={styles.detailsHeading}>
              <Text style={styles.eyebrow}>SONG OPTIONS</Text>
              <Text numberOfLines={1} style={styles.detailsTitle}>{track?.title}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close song options"
              onPress={onClose}
              hitSlop={10}
            >
              <Text style={styles.detailsClose}>×</Text>
            </Pressable>
          </View>
          <View style={styles.trackOptionsList}>
            {track?.unavailable === true && (
              <Option label="Restore access / rescan" styles={styles} onPress={onRestore} />
            )}
            {onPlayNext && track?.unavailable !== true && (
              <Option label="Play next" styles={styles} onPress={onPlayNext} />
            )}
            {track?.unavailable !== true && (
              <Option label="Add to queue" styles={styles} onPress={onAddToQueue} />
            )}
            {onToggleFavorite && (
              <Option
                label={track?.favorite ? 'Remove from favorites' : 'Add to favorites'}
                styles={styles}
                onPress={onToggleFavorite}
              />
            )}
            {onOpenBookmarks && (
              <Option
                label={`Bookmarks (${track?.bookmarks?.length ?? 0})`}
                styles={styles}
                onPress={onOpenBookmarks}
              />
            )}
            <Option
              label="Manage playlists"
              styles={styles}
              disabled={!playlistsReady}
              onPress={onManagePlaylists}
            />
            <Option label="Edit metadata" styles={styles} onPress={onEditMetadata} />
            <Option label="View information" styles={styles} onPress={onViewDetails} />
            <Option label="Change artwork" styles={styles} onPress={onChangeArtwork} />
            {track?.customArtworkUri && (
              <Option label="Clear custom artwork" styles={styles} onPress={onClearArtwork} />
            )}
            <Option
              label="Remove from library"
              styles={styles}
              destructive
              onPress={onRemove}
            />
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function Option({
  label,
  styles,
  destructive = false,
  disabled = false,
  onPress,
}: {
  label: string;
  styles: SheetStyles;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.trackOption,
        destructive && styles.trackOptionDestructive,
        pressed && styles.buttonPressed,
        disabled && styles.buttonDisabled,
      ]}
    >
      <Text
        style={
          destructive ? styles.trackOptionDestructiveText : styles.trackOptionText
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function SleepTimerSheet({
  visible,
  selectedMinutes,
  stopAfterCurrentTrack = false,
  styles,
  onClose,
  onSelect,
  onToggleStopAfterTrack,
}: {
  visible: boolean;
  selectedMinutes: number;
  stopAfterCurrentTrack?: boolean;
  styles: SheetStyles & {
    queueSheet: ViewStyle;
  };
  onClose: () => void;
  onSelect: (minutes: number) => void;
  onToggleStopAfterTrack?: () => void;
}) {
  return (
    <Modal
      animationType="slide"
      onRequestClose={onClose}
      transparent
      visible={visible}
    >
      <View style={styles.detailsBackdrop}>
        <Pressable accessible={false} onPress={onClose} style={StyleSheet.absoluteFill} />
        <SafeAreaView style={[styles.detailsSheet, styles.trackOptionsSheet]}>
          <View style={styles.detailsHeader}>
            <View style={styles.detailsHeading}>
              <Text style={styles.eyebrow}>PLAYBACK</Text>
              <Text style={styles.detailsTitle}>Sleep timer</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close sleep timer"
              onPress={onClose}
              hitSlop={10}
            >
              <Text style={styles.detailsClose}>×</Text>
            </Pressable>
          </View>
          <View style={styles.trackOptionsList}>
            {onToggleStopAfterTrack && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: stopAfterCurrentTrack }}
                onPress={onToggleStopAfterTrack}
                style={styles.trackOption}
              >
                <Text style={styles.trackOptionText}>
                  {stopAfterCurrentTrack ? '✓ Finish current song' : 'Finish current song'}
                </Text>
              </Pressable>
            )}
            {[0, 15, 30, 45, 60].map((minutes) => (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selectedMinutes === minutes && !stopAfterCurrentTrack }}
                key={minutes}
                onPress={() => onSelect(minutes)}
                style={styles.trackOption}
              >
                <Text style={styles.trackOptionText}>
                  {minutes === 0
                    ? selectedMinutes === 0 && !stopAfterCurrentTrack
                      ? '✓ Off'
                      : 'Off'
                    : selectedMinutes === minutes
                      ? `✓ ${minutes} minutes`
                      : `${minutes} minutes`}
                </Text>
              </Pressable>
            ))}
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
