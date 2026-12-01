# Soundroom Code Review

Date: 2026-11-22

**Resolution status:** All findings, including the follow-up findings, are resolved.

## Implemented recommended features

The following additional features were implemented:

- **Status: Implemented** — Automatic native folder refresh on app resume and existing drop-folder rescans.
- **Status: Implemented** — Listening history through Recently Played and Most Played library views.
- **Status: Implemented** — Sleep timer, gapless playback, and configurable crossfade timing.
- **Status: Implemented** — Embedded lyrics display in track information.
- **Status: Implemented** — Advanced search filters for lyrics, favorites, unplayed tracks, and AI-tagged tracks.
- **Status: Implemented** — Listening-duration and play-count statistics in Settings.
- **Status: Implemented** — Custom artwork selection and clearing through song options.
- **Status: Implemented** — Lime, violet, sunset, and ocean now-playing accent themes.

## Scope and validation

Reviewed the React Native/Expo application code in this repository, with particular attention to playback, queue behavior, imports, local persistence, browser storage, AI analysis, and platform configuration.

Validation performed:

- `npx tsc --noEmit` — passed
- `npx expo lint` — passed

No automated test suite is currently configured in the package scripts or repository.

## Findings

### High — Equalizer setup failure can mute native playback

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), native `onAudioLoad` equalizer setup around L2555-L2581

The native equalizer setup creates a `MediaElementAudioSourceNode`, creates and connects five filters, and then connects the final filter to the audio destination.

If filter creation or connection fails after `createMediaElementSource(element)` succeeds, the catch block disconnects the source and filters and reports that playback will continue without processing. It does **not** reconnect the source directly to `audioContext.destination`. The media element may therefore be left with no active audio route, muting playback instead of falling back.

**Recommendation:** On partial setup failure, explicitly disconnect the source and connect it directly to `audioContext.destination`, or retain a direct fallback connection from the outset. Clear and restore the equalizer refs only after the fallback route is established.

### Medium — Android hardware Back does not close overlays or sheets

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), hardware BackHandler effect around L1516-L1537

The Android hardware Back handler handles the browse menu, settings, selected groups/playlists, and browse mode. It does not handle open modal or sheet states such as the player, queue, equalizer, playlist editor, track details, track options, or playlist track picker.

Pressing Back in these states therefore falls through to normal app behavior instead of dismissing the topmost UI surface. This is inconsistent with Android navigation expectations and can make the app appear to close or exit unexpectedly.

**Recommendation:** Track the modal/sheet state centrally or add a back-navigation priority chain that closes the most recently opened surface first. Consider preventing duplicate transitions when a modal and its underlying page also remain open.

### Medium — Switching away from shuffle leaves stale shuffle ordering

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `toggleShuffle` around L2305-L2319

Turning shuffle off only sets `isShuffling` to false. It does not restore a deterministic queue order or clear the randomized queue. Later playback transitions continue to use the existing randomized `playbackQueue`.

The behavior is especially surprising after manually enabling shuffle, because subsequent play, next, and previous operations still follow the shuffled order even though shuffle is visibly disabled.

**Recommendation:** Define shuffle disable semantics explicitly. Either restore the original queue (retaining the current track) or relabel the control as “shuffle remaining tracks” and keep the existing queue. The implementation and README should agree on the behavior.

### Medium — AI playlists can retain stale track membership

**Status: Resolved**

**Location:** [musicAi.ts](/Users/preethishchandray.b/Github/soundroom/musicAi.ts), `createGeneratedPlaylists` around L50-L98

The generated AI playlist lists are rebuilt only after at least one track is successfully processed or fails. The rebuild uses the saved playlist state and merges AI results into library tracks.

AI-labeled playlists are not deduplicated by track ID or by normalized label. If duplicate tag entries, case variants, or newly generated labels are present, a track can occur more than once in a generated playlist, and same-label variants can produce nearly duplicate playlists.

**Recommendation:** Normalize category and label names before building IDs, deduplicate track IDs with `Set`, and regenerate stale AI playlists based on the complete merged library rather than incrementally.

### Medium — Browser storage has no quota or corruption recovery

**Status: Resolved**

**Location:** [webAudioLibrary.ts](/Users/preethishchandray.b/Github/soundroom/webAudioLibrary.ts), IndexedDB implementation

Web imports store full audio and artwork blobs in IndexedDB. Storage quota errors, private-browsing limits, browser eviction, or a partially successful transaction can leave a library entry pointing to missing browser data. `loadLibrary` reports inaccessible files, but storage cleanup is not coordinated across library entries and blobs.

**Recommendation:** Surface quota/transaction failures before updating library state, store asset size metadata for cleanup decisions, and add a startup reconciliation pass that removes or clearly flags orphaned IndexedDB records.

### Medium — Library persistence and AI persistence use separate queue implementations

**Status: Resolved**

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), library and playlist queue refs around L1595-L1648; [musicAi.ts](/Users/preethishchandray.b/Github/soundroom/musicAi.ts), `withMusicStorageLock`

The UI maintains local library and playlist persistence queues, while AI processing uses a separate storage lock and writes the same `soundroom.library.v1` and `soundroom.playlists.v1` keys.

Although the AI implementation reads and merges the latest library before writing, overlapping UI updates can still interleave due to the multiple queue systems. For example, metadata/library changes made while AI analysis is running are merged through `App.tsx`’s queue, while AI results merge independently.

**Recommendation:** Centralize all reads and writes for library and playlist keys through one storage module/queue, or introduce a versioned compare-and-update pattern that retries the merge on every write.

### Low — End-of-queue playback leaves lock-screen state stale

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `onAudioEnded` around L2640-L2651

When the last track in the queue ends, `onAudioEnded` sets playback to paused but does not hide or update `PlaybackNotificationManager`. The lock-screen controls can therefore remain visible with an ended track and stale elapsed/duration state.

**Recommendation:** Hide the notification or explicitly publish a stopped/paused state when there is no next track.

### Low — Repeated library loads can show inaccessible native tracks as playable

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `loadLibrary` around L1970-L2038

The loader retains every valid persisted track even when a native file no longer exists or a saved content URI is no longer accessible. These tracks remain in browsing and queue views and can only fail later when playback starts.

**Recommendation:** Separate persisted-unavailable tracks from the playable library, or mark inaccessible tracks explicitly in the UI and disable play/queue actions until access is restored.

### Low — Android release/build configuration may request unnecessary storage permissions

**Status: Resolved**

**Location:** [app.json](/Users/preethishchandray.b/Github/soundroom/app.json), Android permissions

The Android configuration includes legacy `READ_EXTERNAL_STORAGE` and `WRITE_EXTERNAL_STORAGE` permissions while the app primarily relies on Expo document/directory pickers and private app storage.

On Android versions that enforce scoped storage, these broad permissions can be unnecessary and may complicate store policy review or permission prompts.

**Recommendation:** Remove broad storage permissions unless a native surface is confirmed to require them, and validate the final merged Android manifest after a development build.

## Follow-up findings

### High — Crossfade is not actually crossfaded and can leave volume low

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `onAudioStatus` crossfade logic around L2717

The implementation reduces native or web playback volume to 25%, then immediately remounts the audio element with the next track. It does not overlap the outgoing and incoming tracks or fade them in and out. Native volume is also not restored after the remount, and `crossfadeTriggeredRef` remains set, preventing crossfade from running normally on subsequent tracks.

**Recommendation:** Implement a real crossfade with two simultaneous audio sources or a controller that performs a timed outgoing/incoming gain ramp and restores the configured volume. Reset crossfade state for each new track.

### Medium — Recently Played and Most Played sort controls are misleading

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `sortedTracks` around L2027

The Recent and Most Played views always override `sortMode` with their fixed history and play-count ordering. Selecting another sort option changes the selected chip and sort direction but leaves the displayed list unchanged.

**Recommendation:** Either apply sort changes on top of these views or hide unsupported sort controls and clearly label both views as fixed-order smart lists.

### Medium — Existing tracks do not populate the Lyrics filter

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), advanced filter logic around L1915

The Lyrics filter checks only `track.lyrics`. Existing metadata-loaded tracks can contain a `Lyrics` entry in `track.metadata` without the new top-level field.

**Recommendation:** Include `track.metadata?.Lyrics` in the filter, and migrate or derive the top-level `lyrics` field for existing library entries.

### Medium — Listening-time statistics are callback-count based

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `onAudioStatus` around L2737

Listening time is incremented after five playback status callbacks instead of five elapsed seconds. Callback frequency varies by platform and playback state, so statistics can overcount or undercount and callbacks can be attributed to the wrong track.

**Recommendation:** Accumulate elapsed time from monotonically increasing playback timestamps or compare `status.currentTime` deltas, and persist only verified elapsed duration in a throttled interval.

### Medium — Clearing web custom artwork leaves orphaned IndexedDB data

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `clearTrackArtwork` around L3617

Clearing custom artwork revokes the browser object URL and removes the track field, but does not delete the `web-custom-artwork:*` blob from IndexedDB.

**Recommendation:** Add and call a web helper that deletes the custom artwork key for the track, and verify deletion before clearing the track field.

### Low — Custom artwork is missing in collection groups

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `unsortedGroups` around L1944

Collection group artwork uses embedded `track.artworkUri` directly instead of `getTrackArtworkUri(track)`. Custom artwork therefore does not appear consistently in albums or other grouped views.

**Recommendation:** Use `getTrackArtworkUri(track)` when selecting both initial and fallback artwork for each collection group.

### Low — Sleep timer cycling is unintuitive

**Status: Resolved**

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), sleep timer control around L5007

The control cycles presets in a fixed sequence on each press. It may skip the smallest preset after the timer has been selected or canceled, and there is no direct way to choose a duration.

**Recommendation:** Replace cycling with a timer sheet or menu containing Off, 15, 30, 45, and 60 minutes, while displaying the remaining time during an active timer.
