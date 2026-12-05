# WaveDeck Proposed New Features

This document catalogs relevant feature ideas for the WaveDeck **Music Player**, **IPTV Player**, and **Cross-App / Android TV** experience, mapped to the current codebase in `/Users/preethishchandray.b/Github/wavedeck`.

---

## Music Player Features

### 1. Explicit Favorites (`♥`) Separate from Play Count
- **Status:** Implemented
- **Current state:** The `Favorites` filter in [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) filters tracks by `(track.playCount ?? 0) >= 3`.
- **Proposal:** Add an optional `favorite?: boolean` field on `Track` in [src/musicTypes.ts](/Users/preethishchandray.b/Github/wavedeck/src/musicTypes.ts) (validated in `isTrack` inside [src/musicUtils.ts](/Users/preethishchandray.b/Github/wavedeck/src/musicUtils.ts)), with a quick-toggle button on track rows, [NowPlayingSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/NowPlayingSheet.tsx), and [TrackSheets.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/TrackSheets.tsx). Keep `Most Played` separate from intentional favorites.

### 2. Play Next & Save Queue as Playlist
- **Status:** Implemented
- **Current state:** `addTracksToQueue` only appends tracks to the end of `playbackQueue`.
- **Proposal:**
  - Add a **Play next** action to `TrackOptionsSheet` that inserts the track right after the active item in `playbackQueue`.
  - Add a **Save as playlist** button in [QueueSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/QueueSheet.tsx) to persist a curated queue order directly via `updatePlaylists`.

### 3. Time-Synced Lyrics (`.lrc` & Timestamped Embedded Tags)
- **Status:** Implemented
- **Current state:** `TrackDetailsSheet` renders plain static text from `track.lyrics ?? track.metadata?.Lyrics`.
- **Proposal:** Parse `[mm:ss.xx]` LRC timestamps from embedded tags or adjacent `.lrc` sidecar files during metadata enrichment in [src/audioMetadata.ts](/Users/preethishchandray.b/Github/wavedeck/src/audioMetadata.ts), highlight the active line synced with `playback.currentTime` in `NowPlayingSheet`, and support tap-to-seek on any lyric line.

### 4. A–B Section Loop & Track Bookmarks
- **Status:** Implemented
- **Current state:** Supports whole-track repeat (`isRepeating`) and queue repeat (`isRepeatAll`), plus single resume position persistence per session.
- **Proposal:** Allow marking start (**A**) and end (**B**) timestamps inside `NowPlayingSheet` to loop a section, and optionally save named timestamp bookmarks per track (useful for practice loops, long mixes, podcasts, and audiobooks).

### 5. “Stop After Current Track” in Sleep Timer
- **Status:** Implemented
- **Current state:** `SleepTimerSheet` offers fixed minute presets `[0, 15, 30, 45, 60]`.
- **Proposal:** Add a **Finish current song** option that stops playback when `onAudioEnded` completes for the active track rather than interrupting mid-song.

### 6. Custom EQ Presets & Per-Output Auto-Switching
- **Status:** Implemented
- **Current state:** [EqualizerSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/EqualizerSheet.tsx) provides 8 built-in presets, while [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) listens to `AudioManager.getDevicesInfo()` and `routeChange` events.
- **Proposal:** Allow saving, renaming, and deleting custom 5-band presets in `AsyncStorage`, and optionally binding a preferred EQ preset to specific audio output device names (e.g. headphones vs speaker).

### 7. ReplayGain / Loudness Normalization
- **Status:** Implemented
- **Current state:** Audio passes directly through the 5 peaking `BiquadFilterNode` stages inside the `AudioContext` chain.
- **Proposal:** Extract `REPLAYGAIN_TRACK_GAIN` / `REPLAYGAIN_ALBUM_GAIN` tags in `readTrackMetadata` and insert a pre-EQ gain stage (`GainNode`) to normalize volume jumps between tracks.

### 8. Portable Library Settings & Stats Backup (JSON)
- **Status:** Implemented
- **Current state:** Listening analytics can be exported as JSON (`exportAnalytics`), and playlists export as `.m3u8` (`exportM3u8`), while full library edits/stats stay in local storage.
- **Proposal:** Add full export/import of playlists, metadata overrides, listening statistics, and custom EQ presets into a single portable JSON backup file for device migrations.

---

## IPTV Player Features

### 1. Channel Group (`group-title`) Filtering & Hidden Groups
- **Status:** Implemented
- **Current state:** [src/playlist.ts](/Users/preethishchandray.b/Github/wavedeck/src/playlist.ts) parses `group-title` into `Channel.group`, and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) provides filter pickers for **Playlist**, **Sort By**, **Country**, and **Language** via [src/channelFilters.ts](/Users/preethishchandray.b/Github/wavedeck/src/channelFilters.ts).
- **Proposal:** Add a **Group / Category** filter picker backed by `Channel.group` (with an option to hide unwanted groups from the library and search results).

### 2. Global “What’s On Now” Guide View & Programme Reminders
- **Status:** Implemented
- **Current state:** `programmeGuide` displays up to 4 upcoming entries for `selectedChannel`.
- **Proposal:** Add a searchable **What’s On Now** guide view across all channels matched against `loadedGuides` ([src/guide.ts](/Users/preethishchandray.b/Github/wavedeck/src/guide.ts)), plus local notifications to remind users before an upcoming programme begins.

### 3. Recently Watched Channels & Quick Recall
- **Status:** Implemented
- **Current state:** Supports `favoriteChannelIds` and a single restored `selectedChannelId`.
- **Proposal:** Persist a short `recentChannelIds` history list in [src/storage.ts](/Users/preethishchandray.b/Github/wavedeck/src/storage.ts) to enable one-tap channel recall / toggling between recently watched streams.

### 4. Local File Import for Playlists & Guides (`.m3u`, `.m3u8`, `.xml`, `.xml.gz`)
- **Status:** Implemented
- **Current state:** The Add Source modal in `IPTVScreen` accepts only HTTP/HTTPS URLs or pasted text.
- **Proposal:** Integrate `expo-document-picker` into the IPTV Add Source modal for local M3U/M3U8 playlists and XMLTV guides, with `.xml.gz` decompression before `parseXmltv`.

### 5. Video Aspect Ratio / Fill Mode & Audio Track Selection
- **Status:** Implemented
- **Current state:** `VideoView` uses hardcoded `contentFit="contain"` and [VlcStreamPlayer.native.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/VlcStreamPlayer.native.tsx) uses `resizeMode="contain"`, alongside speed and `CC` subtitle menus.
- **Proposal:** Add a **Fit / Fill / Cover** aspect mode toggle in the IPTV player bar and an **Audio Track** selector when a stream exposes multiple language audio tracks.

### 6. Custom Favourite Reordering & Parental PIN Lock
- **Status:** Implemented
- **Current state:** Favourites render in source order; all playlists and groups are always visible.
- **Proposal:** Allow drag/button reordering of `favoriteChannelIds`, and add an optional PIN lock to protect chosen playlists or `group-title` categories (masking protected entries in browse/search when locked).

### 7. Batch Dead-Stream Checker
- **Status:** Implemented
- **Current state:** Stream errors surface only when a user selects a channel and playback times out or fails.
- **Proposal:** Provide an on-demand per-playlist reachability check (bounded concurrency + timeout) to flag dead URLs and highlight working fallback streams ahead of channel surfing.

---

## Cross-App & Android TV Features

### 1. Shared Sleep Timer for IPTV Playback
- **Status:** Implemented
- **Current state:** The sleep timer applies only to the Music Player audio transport.
- **Proposal:** Allow the sleep timer to pause active IPTV playback (both `expo-video` and `VlcStreamPlayer`) as well as music playback.

### 2. Enhanced Android TV Navigation & Quick Channel Switching
- **Status:** Implemented
- **Current state:** [plugins/with-android-tv.js](/Users/preethishchandray.b/Github/wavedeck/plugins/with-android-tv.js) configures Leanback support and both tabs use [src/TVFocusablePressable.tsx](/Users/preethishchandray.b/Github/wavedeck/src/TVFocusablePressable.tsx).
- **Proposal:** Add D-pad channel up/down switching, quick EPG overlay toggles, and numeric channel jump shortcuts in the IPTV player for 10-foot TV remote control.

### 3. Configurable IPTV Auto-Refresh Schedule
- **Status:** Implemented
- **Current state:** `IPTVScreen` calls `refreshAll` automatically on startup after restoring cached sources.
- **Proposal:** Add a setting (`On launch`, `Every 6h`, `Every 24h`, or `Manual only`) in [src/storage.ts](/Users/preethishchandray.b/Github/wavedeck/src/storage.ts) to control background refresh frequency and reduce unnecessary downloads on metered connections.

---

## Upcoming Proposals (Next Batch)

### Music Player Proposals

#### 9. Multi-Select Batch Operations
- **Status:** Proposed
- **Current state:** Track rows only support single-track actions (`TrackOptionsSheet`) or whole-group queueing.
- **Proposal:** Add a selection mode in song and playlist views inside [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) to batch-add tracks to playlists, batch-enqueue, favorite/unfavorite, edit shared album/genre tags, or remove multiple songs at once.

#### 10. Real-Time Audio Spectrum Visualizer & Preamp Control
- **Status:** Proposed
- **Current state:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) connects a native `AudioContext` chain with ReplayGain gain + 5 peaking `BiquadFilterNode` bands, while [EqualizerSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/EqualizerSheet.tsx) exposes only the 5 band sliders.
- **Proposal:** Tap an `AnalyserNode` into the existing audio graph to render an optional liquid-glass spectrum/level visualizer inside [NowPlayingSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/NowPlayingSheet.tsx), and add a manual **Preamp** gain slider alongside EQ presets.

#### 11. Long-Form / Audiobook & Mix Playback Mode
- **Status:** Proposed
- **Current state:** Only the single last-played track persists its resume timestamp (`PLAYBACK_SESSION_KEY`), and notification `skipForward`/`skipBackward` controls remain disabled in [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx).
- **Proposal:** Persist per-track **Remember position** state (extending timestamp bookmarks in [NowPlayingSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/NowPlayingSheet.tsx)) and enable configurable `±15s / ±30s` skip buttons in both the in-app player and lock-screen notification controls.

#### 12. Rule-Based Smart Playlists & Library Duplicate Cleanup UI
- **Status:** Proposed
- **Current state:** `Track` records already persist `bpm`, `year`, `addedAt`, `playCount`, `favorite`, `lastPlayedAt`, and `aiTags`, while duplicate detection runs only during import.
- **Proposal:** Add rule-based auto-updating playlists (e.g., *Recently Added*, *Unplayed*, *High BPM*, *Never Skipped Favorites*, or saved AI mood/genre queries) plus an on-demand duplicate scanner to compare and prune redundant library files.

---

### IPTV Player Proposals

#### 8. Xtream Codes Login & Live / VOD / Series Separation
- **Status:** Proposed
- **Current state:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) and [src/playlist.ts](/Users/preethishchandray.b/Github/wavedeck/src/playlist.ts) support M3U/M3U8 and XMLTV sources and display all entries in one flat channel list.
- **Proposal:** Add an **Xtream Codes** source option (server URL + username + password, deriving live streams and XMLTV EPG) and split **Live TV**, **Movies (VOD)**, and **Series** sections with per-item resume position persistence for seekable VOD/Series playback.

#### 9. Timeline EPG TV Grid & Catch-Up Support
- **Status:** Proposed
- **Current state:** The guide shows a "What's On Now" card list and up to 4 upcoming entries for `selectedChannel`.
- **Proposal:** Add a horizontal **channels × hours timeline EPG grid** (touch + Android TV D-pad navigable) and parse `#EXTINF` `catchup` / `catchup-source` attributes to play past programmes directly when supported by the provider.

#### 10. Stream Diagnostics Overlay & Floating Cross-Tab Mini-Player
- **Status:** Proposed
- **Current state:** Switching away from the IPTV tab pauses video (`!active` pauses both `player` and `VlcStreamPlayer` in [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx)), and active recovery internals are not exposed cleanly.
- **Proposal:** Add an optional **Stream Stats / Info** toggle showing active player engine (`expo-video` vs `VLC` vs `Chromecast`), resolution cap, current stream index/URL, and retry state, plus an optional mini-player dock when browsing Music or Settings.

---

### Cross-App & Backup Proposals

#### 4. Unified App Backup Including IPTV & Settings
- **Status:** Proposed
- **Current state:** Music exports/imports a portable JSON backup (playlists, metadata overrides, EQ presets, stats), whereas IPTV sources, guide links, favorite ordering, hidden groups, and parental PIN settings in [src/storage.ts](/Users/preethishchandray.b/Github/wavedeck/src/storage.ts) have no export/import flow.
- **Proposal:** Include IPTV sources, guide links, favorites, hidden groups, and preferences in the portable JSON backup/restore format for seamless device migrations.
