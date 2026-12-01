import {
  Keyboard,
  ScrollView,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import GlassSurface from '../../GlassSurface';
import Pressable from '../TVFocusablePressable';
import type { SortMode } from '../musicTypes';

type LibraryHeaderStyles = {
  topBar: ViewStyle;
  brandLockup: ViewStyle;
  brandIcon: ViewStyle;
  brandIconText: TextStyle;
  brandName: TextStyle;
  libraryHeading: ViewStyle;
  eyebrow: TextStyle;
  sectionTitle: TextStyle;
  groupBack: ViewStyle;
  groupBackText: TextStyle;
  libraryHeadingActions: ViewStyle;
  newPlaylistButton: ViewStyle;
  newPlaylistButtonText: TextStyle;
  shuffleButton: ViewStyle;
  buttonDisabled: ViewStyle;
  shuffleButtonText: TextStyle;
  songCount: ViewStyle;
  songCountNumber: TextStyle;
  songCountLabel: TextStyle;
  sortRow: ViewStyle;
  sortLabel: TextStyle;
  sortOptions: ViewStyle;
  sortOptionsScroller: ViewStyle;
  sortChip: ViewStyle;
  sortChipSelected: ViewStyle;
  sortChipPressed: ViewStyle;
  sortChipText: TextStyle;
  sortChipTextSelected: TextStyle;
  sortDirectionButton: ViewStyle;
  sortDirectionArrow: TextStyle;
  sortDirectionText: TextStyle;
  searchBoxContent: ViewStyle;
  searchBox: ViewStyle;
  searchIcon: TextStyle;
  searchInput: TextStyle;
  clearSearch: TextStyle;
  filterChips: ViewStyle;
  filterChip: ViewStyle;
  filterChipSelected: ViewStyle;
  filterChipText: TextStyle;
  filterChipTextSelected: TextStyle;
  notice: ViewStyle;
  noticeGlass: ViewStyle;
  noticeContent: ViewStyle;
  noticeText: TextStyle;
  noticeClose: TextStyle;
};

type SortOption = { id: SortMode; label: string };
type AdvancedFilter =
  | 'all'
  | 'lyrics'
  | 'favorites'
  | 'unplayed'
  | 'ai'
  | 'unavailable';

export function LibraryHeader({
  browseMode,
  selectedGroupTitle,
  selectedPlaylistName,
  activeModeLabel,
  listingPlaylists,
  listingGroups,
  tracksExist,
  playlistsExist,
  currentCount,
  fixedHistoryView,
  sortOptions,
  sortMode,
  sortDirection,
  search,
  advancedFilter,
  playlistsReady,
  sortedTracksEmpty,
  notice,
  colors,
  isLight,
  styles,
  onBack,
  onOpenPlaylistEditor,
  onShuffle,
  onSortModeChange,
  onSortDirectionChange,
  onSearchChange,
  onAdvancedFilterChange,
  onClearNotice,
}: {
  browseMode: string;
  selectedGroupTitle?: string;
  selectedPlaylistName?: string;
  activeModeLabel: string;
  listingPlaylists: boolean;
  listingGroups: boolean;
  tracksExist: boolean;
  playlistsExist: boolean;
  currentCount: number;
  fixedHistoryView: boolean;
  sortOptions: SortOption[];
  sortMode: SortMode;
  sortDirection: 'ascending' | 'descending';
  search: string;
  advancedFilter: AdvancedFilter;
  playlistsReady: boolean;
  sortedTracksEmpty: boolean;
  notice: string;
  colors: { muted: string; accent: string };
  isLight: boolean;
  styles: LibraryHeaderStyles;
  onBack: () => void;
  onOpenPlaylistEditor: () => void;
  onShuffle: () => void;
  onSortModeChange: (mode: SortMode) => void;
  onSortDirectionChange: () => void;
  onSearchChange: (value: string) => void;
  onAdvancedFilterChange: (filter: AdvancedFilter) => void;
  onClearNotice: () => void;
}) {
  const hasSelection = Boolean(selectedGroupTitle || selectedPlaylistName);
  const title =
    selectedGroupTitle ??
    selectedPlaylistName ??
    (browseMode === 'songs' ? 'All songs' : activeModeLabel);

  return (
    <View>
      <View style={styles.topBar}>
        <View style={styles.brandLockup}>
          <View style={styles.brandIcon}>
            <Text style={styles.brandIconText}>♫</Text>
          </View>
          <Text style={styles.brandName}>WAVEDECK</Text>
        </View>
      </View>

      <View style={styles.libraryHeading}>
        <View>
          {hasSelection && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Back to ${
                browseMode === 'playlists' ? 'playlists' : activeModeLabel.toLowerCase()
              }`}
              onPress={onBack}
              style={styles.groupBack}
            >
              <Text style={styles.groupBackText}>
                ‹ {(browseMode === 'playlists' ? 'PLAYLISTS' : activeModeLabel).toUpperCase()}
              </Text>
            </Pressable>
          )}
          <Text style={styles.eyebrow}>YOUR COLLECTION</Text>
          <Text style={styles.sectionTitle}>{title}</Text>
        </View>
        <View style={styles.libraryHeadingActions}>
          {browseMode === 'playlists' && !selectedPlaylistName && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !playlistsReady }}
              disabled={!playlistsReady}
              onPress={onOpenPlaylistEditor}
              style={styles.newPlaylistButton}
            >
              <Text style={styles.newPlaylistButtonText}>＋ NEW</Text>
            </Pressable>
          )}
          {(browseMode === 'songs' || selectedPlaylistName !== undefined) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Shuffle ${selectedPlaylistName ?? 'songs'}`}
              accessibilityState={{ disabled: sortedTracksEmpty }}
              disabled={sortedTracksEmpty}
              onPress={onShuffle}
              style={[
                styles.shuffleButton,
                sortedTracksEmpty && styles.buttonDisabled,
              ]}
            >
              <Text style={styles.shuffleButtonText}>⤨ SHUFFLE</Text>
            </Pressable>
          )}
          <View style={styles.songCount}>
            <Text style={styles.songCountNumber}>{currentCount}</Text>
            <Text style={styles.songCountLabel}>
              {listingPlaylists ? 'PLAYLISTS' : listingGroups ? 'GROUPS' : 'TRACKS'}
            </Text>
          </View>
        </View>
      </View>

      {!fixedHistoryView && (tracksExist || (listingPlaylists && playlistsExist)) && (
        <View style={styles.sortRow}>
          <Text style={styles.sortLabel}>SORT BY</Text>
          <ScrollView
            contentContainerStyle={styles.sortOptions}
            horizontal
            style={styles.sortOptionsScroller}
            showsHorizontalScrollIndicator={false}
          >
            {sortOptions.map((option) => {
              const selected = sortMode === option.id;
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${option.label}`}
                  accessibilityState={{ selected }}
                  key={option.id}
                  onPress={() => onSortModeChange(option.id)}
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.sortChip,
                    selected && styles.sortChipSelected,
                    pressed && styles.sortChipPressed,
                  ]}
                >
                  <Text style={[styles.sortChipText, selected && styles.sortChipTextSelected]}>
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Sort ${sortDirection}`}
            accessibilityHint="Changes the sort order between ascending and descending."
            onPress={onSortDirectionChange}
            style={({ pressed }) => [
              styles.sortDirectionButton,
              pressed && styles.sortChipPressed,
            ]}
          >
            <Text style={styles.sortDirectionArrow}>
              {sortDirection === 'ascending' ? '↑' : '↓'}
            </Text>
            <Text style={styles.sortDirectionText}>
              {sortDirection === 'ascending' ? 'ASC' : 'DESC'}
            </Text>
          </Pressable>
        </View>
      )}

      {(tracksExist || playlistsExist) && (
        <>
          <GlassSurface
            light={isLight}
            contentStyle={styles.searchBoxContent}
            intensity={30}
            style={styles.searchBox}
          >
            <Text style={styles.searchIcon}>⌕</Text>
            <TextInput
              accessibilityLabel={listingPlaylists ? 'Search playlists' : 'Search your songs'}
              autoCapitalize="none"
              onChangeText={onSearchChange}
              onSubmitEditing={Keyboard.dismiss}
              placeholder={
                listingPlaylists
                  ? 'Search playlists...'
                  : 'Search songs, albums, artists...'
              }
              placeholderTextColor={colors.muted}
              returnKeyType="search"
              selectionColor={colors.accent}
              style={styles.searchInput}
              value={search}
            />
            {search.length > 0 && (
              <Pressable onPress={() => onSearchChange('')} accessibilityLabel="Clear search">
                <Text style={styles.clearSearch}>×</Text>
              </Pressable>
            )}
          </GlassSurface>
          {!listingPlaylists && (
            <ScrollView
              contentContainerStyle={styles.filterChips}
              horizontal
              showsHorizontalScrollIndicator={false}
            >
              {([
                ['all', 'All'],
                ['lyrics', 'Lyrics'],
                ['favorites', 'Favorites'],
                ['unplayed', 'Unplayed'],
                ['ai', 'AI tagged'],
                ['unavailable', 'Unavailable'],
              ] as const).map(([filter, label]) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: advancedFilter === filter }}
                  key={filter}
                  onPress={() => onAdvancedFilterChange(filter)}
                  style={[
                    styles.filterChip,
                    advancedFilter === filter && styles.filterChipSelected,
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      advancedFilter === filter && styles.filterChipTextSelected,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </>
      )}

      {notice.length > 0 && (
        <GlassSurface
          light={isLight}
          contentStyle={styles.notice}
          intensity={28}
          style={styles.noticeGlass}
        >
          <Pressable
            accessibilityRole="alert"
            accessibilityLabel={notice}
            onPress={onClearNotice}
            style={styles.noticeContent}
          >
            <Text style={styles.noticeText}>{notice}</Text>
            <Text style={styles.noticeClose}>×</Text>
          </Pressable>
        </GlassSurface>
      )}
    </View>
  );
}
