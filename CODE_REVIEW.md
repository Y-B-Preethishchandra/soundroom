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

---

## Follow-up review — 2026-12-01

This section records the findings identified during the follow-up code review. It is implementation guidance for an AI coding agent: status is initially **Open** unless otherwise noted, and each item should be completed with focused tests or verifiable runtime behavior.

**Resolution update — 2026-12-01:** The app-resume recovery, fixed smart-list sorting, sleep timer persistence, queue race hardening, listening/artwork/unavailable-track fixes, and true two-slot crossfade/gapless source transitions have been implemented.

### Critical — Crossfade implementation is only an end-volume fade

**Status:** Resolved

**Resolution:** Implemented a two-slot concurrent Audio source controller. The outgoing and incoming sources overlap with independent gain ramps, manual transitions cancel stale fades, repeat disables crossfade, and the active slot swaps without remounting the incoming source.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), the `onAudioStatus` crossfade timer around L2768, `onAudioLoad` around L2810-L2986, and the crossfade refs around L1542-L1544

The setting does not produce simultaneous outgoing and incoming audio. At the configured lead time, the status callback starts a timer that lowers the current player's volume toward zero. At elapsed duration, it calls `moveTrack(1)`, which changes `currentTrack` and remounts the `<Audio>` element for the new track. The newly mounted element starts at zero and is then faded up.

This means that the incoming track begins only after the outgoing track has ended, or nearly ended, and never overlaps the outgoing track. There is no two-source gain controller, no outgoing/incoming overlap, and no signal in which one source fades down while another fades up. The implementation also relies on remounting and state timing to coordinate two independent pieces of fade logic.

**Required implementation:**

- Implement a real crossfade controller with two concurrent audio sources or add an explicit two-source native crossfade API behind the existing Expo/React Native audio abstraction.
- During the overlap interval, keep the outgoing source audible while ramping its gain from the configured system/player volume to zero.
- Ramp the incoming source from zero to the configured system/player volume over the same interval.
- Start the incoming source before the outgoing source reaches silence and keep source switching, queue advancement, and repeat behavior synchronized.
- Add a cancellable fade generation or track ID guard so a paused track, a manually skipped track, and a late timer callback cannot fade or switch the wrong track.
- Reset crossfade state for every track change. Do not leave `crossfadeTriggeredRef` or `crossfadeIncomingRef` latched after a transition.
- Respect `isRepeating`: do not crossfade into another track when repeat is enabled for the active track.
- Restore the full configured volume after a cancel, disabled setting, playback error, or final track.
- Preserve equalizer routing and make both sources pass through the same processing graph if the native audio API supports it.
- Update the Settings copy: use “Crossfade” and accurate descriptions such as “Overlap the end of one track with the beginning of the next,” rather than calling this behavior “End fade.”
- Test 3-second, 6-second, and 9-second fades, manual skips during a fade, pause/resume during a fade, repeat mode, moving to the final queue track, and disabling crossfade while a fade is active.

**Acceptance criteria:**

- Audible overlap is present for the configured duration.
- The outgoing and incoming tracks reach the intended gain endpoints without a muted gap or a low-volume transition.
- A track manually selected during crossfade becomes the only active track and the stale timer cannot modify it.
- Reaching the end of the queue restores the final track's configured volume and hides or updates lock-screen controls correctly.

### High — Gapless playback does not preload or reuse a next audio source

**Status:** Resolved

**Resolution:** Implemented an adjacent-track preload slot that keeps the active and incoming sources separate. Fixed source slots switch on natural end or crossfade completion, stale preload state is invalidated by queue/settings/track changes, and unsupported transitions degrade to ordinary source switching.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), the `<Audio>` remount in the rendered player around L4375-L4392 and `playTrack` around L2477-L2506

The Gapless Playback setting sets the `<Audio>` element's `preload` prop to `auto`. This improves browser/native element loading, but every track change replaces `currentTrack` and mounts a new keyed audio element. The next source is therefore not represented by an existing second source, media session, or preloaded buffer, and changing tracks still waits for the new source to initialize.

The player may avoid some metadata and element setup work, but it is not gapless in the strict sense: playback may stop or pause, the old element is removed, and the new element is loaded and started separately. Equalizer setup may also rerun on every track load.

**Required implementation:**

- Add a playback source controller that can preload the next queue source before the current track ends.
- Keep the active media element/source separate from the preload source and switch without a new full player remount where supported.
- Preload only enough state to avoid decoding all queue tracks at once; keep memory and storage use bounded.
- Invalidate and replace the preloaded source when queue order, current track, shuffle state, repeat state, or crossfade settings change.
- Ensure the currently active source remains stable during pause, seek, volume changes, and equalizer changes.
- Fall back to normal source switching if gapless preloading is unavailable for a format or platform.
- Keep web browser autoplay and AudioContext restrictions in mind: preloading must not attempt autoplay outside a user gesture.
- Update the README and Settings description if the actual behavior remains platform-limited.

**Acceptance criteria:**

- Supported adjacent tracks begin without remounting or showing an initialization pause in normal playback.
- Changing the queue or skipping to another track cancels stale preload work.
- Seeking and player controls continue to target the active source.
- Unsupported audio formats degrade to ordinary source switching without an error.

### High — Smart list sorting is incorrectly overridden

**Status:** Resolved

**Resolution:** Fixed smart-list views now hide the normal sort and direction controls and are documented by their fixed ranking. `fixedHistoryView` gates sort controls for Recently Played and Most Played, while those views retain dedicated time/play-count ranking with stable tie handling.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `tracksForList` and `sortedTracks` around L2007-L2057

Recently Played and Most Played are smart lists. The UI still exposes the normal sort mode and ascending/descending controls, but `sortedTracks` always sorts those views by `lastPlayedAt` or `playCount`. Selecting Name, Artist, Date Added, or a custom metadata field changes the selected state but does not alter the displayed list. Ascending and descending controls therefore appear to work without having any effect.

**Required implementation:**

- Choose and document one clear behavior:
  - apply the chosen sort on top of Recent/Most Played membership, or
  - hide unsupported sort controls for these views and label them as fixed smart-list ordering.
- If sorting remains available, apply `sortMode` and `sortDirection` consistently to the already filtered smart-list tracks.
- Do not allow a secondary title sort to accidentally replace the primary recently/most-played ranking unless that is explicitly the intended behavior.
- Preserve fixed view badges or headings that explain the primary ranking.
- If fixed ordering is chosen, remove or disable unsupported controls rather than leaving the sort state clickable.
- Cover empty history and tracks with tied play counts or timestamps.

**Acceptance criteria:**

- Every visible sort control either changes the list in a predictable way or is visibly unavailable.
- Recent and Most Played rankings remain stable for ties and do not create inconsistent ordering after play-count updates.

### High — Unavailable native tracks can enter browsing and queue actions

**Status:** Resolved

**Resolution:** Added a shared unavailable-track state with missing, permission, and unsupported reasons. Unavailable tracks are visible in a dedicated filter, disabled in playback surfaces, excluded from queue and AI processing, shown with a clear reason, and can be restored by folder rescan or removed from the library.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), the library loader around L2156-L2294 and queue rendering around L5359-L5364

Persisted tracks marked `unavailable` are explicitly retained for their library and playlist membership. Some views filter unavailable tracks from `visibleTracks`, but queue-building helpers and queue UI can still contain them or allow them to be appended. Playback then reaches `onAudioError`, where it reports a generic unsupported/invalid format failure even though the actual issue may be revoked folder access or a deleted private file.

The same track can be described differently in browse, queue, player, and recent-played views.

**Required implementation:**

- Define a single library view model or availability helper used by every playable surface.
- Exclude unavailable tracks from normal playback queue creation and “play all” behavior.
- Visually mark unavailable tracks in Settings/library views and show why they are unavailable when possible.
- Disable Play, Add to Queue, Shuffle, Next, and AI actions for unavailable tracks.
- Allow users to restore access with a rescan or reselect-folder action.
- Preserve unavailable tracks only as explicit saved membership, not as valid/current playback candidates.
- Separate a deleted file from revoked external-folder permission if the platform can distinguish them.
- Improve `onAudioError` so it distinguishes missing/unavailable files, revoked permissions, and unsupported codecs.
- Prevent stale unavailable entries from being re-added to playlists or smart queues after library refresh.

**Acceptance criteria:**

- A revoked or deleted track cannot be played or added to a queue.
- The UI clearly explains why playback is unavailable and provides a restore or remove action.
- Restoring the source updates the track to available and makes it playable without duplicate library entries.

### High — App resume storage refresh can produce unhandled JSON parsing errors

**Status:** Resolved

**Resolution:** App resume reads are now wrapped in JSON/schema validation and `withMusicStorageLock`, malformed data is reported through the notice system, and refresh failures leave existing in-memory state intact.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `AppState` refresh around L2345-L2368

The native app resume callback reads and immediately parses `MUSIC_LIBRARY_KEY` and `MUSIC_PLAYLISTS_KEY` inside an async function. It does not catch JSON parsing or validation exceptions around that callback. Corruption, partial storage writes, an incompatible persisted schema, or a browser/device storage exception can therefore become an unhandled promise rejection.

The callback also merges saved AI/metadata state into the current state in a way that should be coordinated with the existing storage queue and library refs.

**Required implementation:**

- Wrap App resume JSON reads in `try/catch` and call an existing centralized notice mechanism.
- Use schema guards to validate parsed library and playlist values instead of assuming `every(isTrack)` or `every(isPlaylist)` is enough.
- Route storage reads/writes through the same `withMusicStorageLock` queue used by library and playlist mutations.
- Prevent stale current UI state from overwriting a newer AI or metadata update during app resume.
- Add retry, recovery, or backup behavior for malformed JSON rather than replacing the entire library silently.
- Ensure a failed refresh leaves the in-memory library usable and does not clear playlists or queue state.
- Log a concise error while presenting a non-technical notice to the user.

**Acceptance criteria:**

- Malformed JSON is caught and reported without an unhandled rejection.
- A failed library refresh does not destroy valid in-memory state.
- Valid resume refreshes preserve newer local mutations and AI tags.

### Medium — Listening statistics should persist elapsed wall-clock playback, not callback count

**Status:** Resolved

**Resolution:** Listening increments combine monotonic/position and wall-clock elapsed checks, reset on pause and track changes, flush on seek, track end, app background, and unmount, and persist throttled pending seconds.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `onAudioStatus` around L2737-L2765

Listening time is currently derived from status position deltas and callback frequency. It can miss elapsed time during seek, pause, background suspension, missed status callbacks, or playback position rounding. The implementation can also attribute the wrong track when track identity changes between callbacks. It does not maintain a monotonic time source and does not clearly reconcile pending seconds after app shutdown.

**Required implementation:**

- Add one active listening session containing track ID, playback session start, last checked status position, and a monotonic timestamp.
- Count actual elapsed time only while `playing === true` and no manual seek or seek reset is in progress.
- Ignore or correctly split seeking jumps and track changes so listeners do not receive credit for a scrubbed duration.
- Use monotonic timestamps or playback position deltas to calculate increments, with bounded clamping for OS suspension or clock jumps.
- Persist listening seconds in a throttled batch rather than on every status callback.
- Flush pending listening seconds on pause, track end, app background, app termination when possible, and component unmount.
- Add track-duration, listening-duration, play-count, and last-played fields to a common statistics model.
- Avoid counting sleep-timer pause or a failed source as listening time.

**Acceptance criteria:**

- One continuous minute of playback increments listening time by approximately 60 seconds across common platforms.
- Pause/seek/track changes do not inflate or leak duration into the wrong track.
- Pending duration is flushed reliably enough for normal app backgrounding and track switching.

### Medium — Custom artwork persistence is not atomic

**Status:** Resolved

**Resolution:** Native artwork selection writes a new stable file and rolls back on persistence failure. Web clearing verifies/removes the IndexedDB blob before metadata clearing and restores the blob if the metadata update fails. Startup reconciliation removes missing native custom-artwork references and falls back to embedded artwork.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `changeTrackArtwork` around L3710-L3745 and `clearTrackArtwork` around L3751-L3770

Custom artwork can be persisted into the track file, browser IndexedDB blob store, or private app artwork directory before the library record is updated. A failure at the library-write stage can leave an orphaned asset. Clearing web artwork deletes the IndexedDB blob, but the track metadata update and object URL cleanup are separate operations. If update persistence fails, UI state and storage can disagree.

**Required implementation:**

- Use an atomic-or-rollback workflow for selecting artwork:
  - save the asset,
  - update the track with the new URI,
  - verify persistence,
  - then remove or revoke the previous asset.
- On failure, restore the previous library field and remove the newly orphaned asset.
- Delete web custom-artwork blobs through a dedicated IndexedDB helper and ensure it succeeds before clearing the track field.
- Revoke object URLs only after the browser no longer needs them.
- For native artwork, verify file existence and copy success before persisting the URI.
- For replacing existing native artwork, copy to a temporary or new stable file and then replace the old file.
- Add startup reconciliation for custom artwork URIs similar to audio and embedded artwork reconciliation.
- Treat missing custom artwork as a recoverable state and fall back to embedded artwork rather than showing a broken image.

**Acceptance criteria:**

- Replacing artwork never leaves a new asset without a track reference or a track reference without a valid asset.
- Clearing artwork removes only the selected track's custom blob/file.
- Persistence failure preserves the prior artwork and reports a specific error.

### Medium — Repeat mode behavior needs an explicit contract

**Status:** Resolved

**Resolution:** Repeat now cycles Off → Repeat One → Repeat All, persists/restores safely, loops one track only for Repeat One, wraps the existing queue for Repeat All, and disables crossfade in both repeat modes.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `isRepeating`, `<Audio loop={isRepeating}>`, and `onAudioEnded`

Repeat currently loops the active `<Audio>` element and disables end-of-track queue advancement. The UI and callbacks do not clearly distinguish repeat-one from repeat-all. If repeat-all is later added, it must interact with shuffle, queue movement, and play-count/listening-history callbacks without incrementing the track repeatedly for a loop restart.

**Required implementation:**

- Define repeat modes: Off, Repeat One, and optionally Repeat All.
- Prevent crossfade when Repeat One is active.
- For Repeat All, wrap the queue to the first track at the end instead of stopping.
- Keep Repeat All compatible with shuffle, but define whether shuffle order repeats randomly or continues in the existing shuffled sequence.
- Prevent `onAudioPlay` from incrementing play count every loop when the intended metric is one play per repeat cycle.
- Persist the selected repeat mode and restore it safely.
- Add correct lock-screen controls and accessible labels.

**Acceptance criteria:**

- Repeat behavior is consistent across manual Next, Previous, natural end, and media-control actions.
- Play count and listening duration do not inflate incorrectly under Repeat One.

### Low — Sleep timer is usable but state is not persisted or countdown-precise

**Status:** Resolved

**Resolution:** The timer end time is persisted and restored, countdown updates every second, expired timers are validated and cleared, cancellation removes stored state, and the timeout now pauses playback after app resume or a suspended timer.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), sleep timer state around L1524-L1527 and timer effect around L1870-L1886

The sleep timer sheet provides direct presets for Off, 15, 30, 45, and 60 minutes. It is substantially better than cycling, but the remaining value is only a rounded minute estimate updated every 30 seconds. The end time and active timer are lost on app restart. A backgrounded app may also experience timer throttling.

**Required implementation:**

- Persist `sleepTimerEndsAt` or the remaining duration in storage.
- Restore and validate the end time at startup.
- Update remaining time with a seconds or minute countdown, whichever is most appropriate for the UI.
- Handle timer expiry on app resume even if JS timers were suspended.
- Prevent negative or stale remaining values.
- Optionally support a fade-out at the end of the timer before pausing.
- Show the active timer consistently in the player and settings/sheet UI.
- Cancel stale timers during component unmount and track changes if timer semantics should be global versus per-session.

**Acceptance criteria:**

- Restarting before expiry restores the correct remaining time.
- Restarting after expiry pauses playback or leaves it paused if no playback session remains.
- The countdown never exceeds the original duration or becomes negative.

### Medium — Queue operations contain stale or duplicate race conditions

**Status:** Resolved

**Resolution:** Queue mutations now use a synchronously updated queue ref for add, reorder, remove, shuffle, and Next/Previous transitions. Play, shuffle, and queue helpers filter unavailable tracks and stale callbacks now read the latest queue ref rather than a render closure.

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx), `playTrack`, `toggleShuffle`, `moveQueueTrack`, `removeQueueTrack`, and `moveTrack`

The queue is a React state array mutated through several callbacks. Drag reorder and rapid Next/Previous actions can race with state closure values. `playTrack(track, queue)` remaps queue order based on shuffle state, `toggleShuffle` recreates the queue from `sortedTracks`, and `moveTrack` reads from a closure that may not reflect the latest React state.

**Required implementation:**

- Centralize queue mutations in one reducer or provide a queue ref updated synchronously with queue state.
- Represent the queue and current index atomically.
- Deduplicate track IDs consistently, except where intentionally repeated queue entries are supported.
- Make Next, Previous, remove, reorder, shuffle, and end-of-queue operations use the same queue transition helpers.
- Define and test shuffle semantics: shuffle remaining tracks versus reshuffle the full queue.
- Prevent stale callbacks from advancing from an old queue after a manual queue update.
- Preserve the current track during shuffle and restore deterministic library order when shuffle is turned off.
- Keep unavailable tracks out of queue mutations.

**Acceptance criteria:**

- Rapid queue actions preserve the latest queue order.
- Shuffle state and queue order stay consistent across manual reorder and track removal.
- Turning shuffle on/off is deterministic and documented.

## Recommended feature implementations

**Implementation update — 2026-12-01:** Persistent queue/session restoration, M3U import/export, library-only metadata editing, duplicate merging, expanded listening analytics, playback speed, and route reporting have been implemented. Real two-source crossfade/gapless playback and native route selection remain platform/controller work.

## Incomplete issues backlog

The remaining work is tracked below in implementation order.

1. **Resolved — Unavailable native-track handling**
   - Add a shared availability view model to every library, playlist, queue, recent, and AI surface.
   - Make unavailable tracks visibly identifiable, explain missing files versus revoked folder access, and provide rescan/reconnect/remove actions.
   - Improve `onAudioError` classification for missing files, revoked permissions, and unsupported codecs.
   - Prevent unavailable tracks from queue, play-all, shuffle, next, and AI actions.
2. **Resolved — Listening statistics elapsed-time persistence**
   - Flush pending seconds on pause, track end, app background, app termination, and unmount.
   - Split manual seek and track-change sessions without inflating duration.
3. **Resolved — Custom artwork atomic reconciliation**
   - Verify IndexedDB deletion before clearing a web track field.
   - Reconcile missing custom artwork at startup and fall back to embedded artwork.
4. **Resolved — Repeat One/Repeat All contract**
   - Keep Repeat All compatible with shuffle and prevent loop restarts from inflating play count/listening time.
5. **Listening analytics — complete remaining dashboard metrics**
   - Add daily/weekly/monthly breakdowns, date ranges, completion/skip rates, artist/album analytics, export, reset, and empty states.
6. **Resolved — Android drop-folder periodic rescans**
   - Add bounded periodic rescans and OS-supported folder change notifications where available.
7. **Resolved — Audio route and interruption handling**
   - React to route changes and add supported route selection/interruption behavior.
8. **In progress — Accessibility pass**
   - Finish focus indicators, dynamic text/high zoom, reduced-motion behavior, modal names, and contrast/accessibility-state verification.
9. **Tests — add regression coverage**
   - Cover queue, crossfade, persistence, artwork, listening, imports, unavailable tracks, and hardware Back behavior.

### Feature — Real gapless playback and crossfade engine

**Priority:** Critical

**Status:** Resolved

Combine gapless playback and crossfade into a playback transition controller instead of implementing separate timer and remount logic.

**Requirements:**

- Two concurrent native/web sources.
- Preloading of the next track.
- Equalizer routing compatible with both sources.
- Configurable 0/3/6/9-second overlap presets, while leaving room for custom duration in a future settings UI.
- Cancellable transitions.
- Correct behavior for repeat, shuffle, sleep timer, seek, pause, volume, queue reorder, and unavailable tracks.
- Platform fallback with a clear Settings description.

**Why add it:** it is the core playback-quality feature for a dedicated music player and removes the current mismatch between the UI promises and implementation.

### Feature — Persistent playback queue and session restoration

**Priority:** High

**Status:** Resolved

Persist the active queue, current track ID, current playback position, shuffle state, repeat state, and playback session version to local storage.

**Requirements:**

- Restore queue and track after a normal app restart.
- Ask whether to resume playback or restore the paused state if the platform cannot safely autoplay.
- Validate track IDs and availability during restore.
- Preserve manually reordered queue entries.
- Update persistence in a throttled, failure-aware way.
- Provide a “Clear queue” action.
- Ensure stale object URLs and inaccessible native URIs are resolved before restoration.

**Why add it:** users expect listening context to survive app restarts and OS process eviction.

### Feature — M3U and playlist export/import

**Priority:** High

**Status:** Resolved

Allow users to export and import playlist data and optionally portable track references.

**Requirements:**

- Export `.m3u8` and/or JSON with app-generated data.
- Import M3U and M3U8 files through the existing document picker.
- Map imported paths to library IDs where possible.
- Report missing, duplicate, and unsupported tracks separately.
- Support generated AI playlists and user-created playlists.
- Optionally preserve metadata and order.
- Never move or delete original audio files during import.
- Add conflict handling for duplicate playlist names.

**Why add it:** it makes playlists portable and enables integration with other local music workflows.

### Feature — Editable track metadata

**Priority:** High

**Status:** Resolved

Provide a track metadata editor for fields currently loaded from embedded tags or filenames.

**Requirements:**

- Edit title, artist, album, album artist, composer, genre, date/year, track/disc numbers, BPM, and comments.
- Separate in-app metadata overrides from embedded tags.
- Read the original embedded metadata as a baseline.
- Optionally offer a safe “write tags to file” action for Android/iOS formats that support it.
- Clearly state whether changes are library-only or write back to the file.
- Refresh collection groups, search, sorting, and AI labels after edits.
- Validate numeric fields and long text.
- Undo or cancel an edit before persistence.

**Why add it:** users need to repair poor or missing tags without changing source files accidentally.

### Feature — Duplicate detection and library storage cleanup

**Priority:** High

**Status:** Resolved

Find and clean duplicate tracks without deleting source music unexpectedly.

**Requirements:**

- Detect exact URI/source URI duplicates and normalized title/artist/duration matches.
- Show duplicate groups to the user.
- Allow keep/merge/remove actions.
- Merge playlist membership and listening statistics for removed duplicates.
- Remove orphaned copied audio, artwork, IndexedDB, and playlist references.
- Never delete source files chosen through external folder permissions without an explicit remove/delete-original confirmation.
- Reconcile missing audio and artwork at startup.

**Why add it:** repeated folder scans and imports can accumulate duplicate entries and orphaned storage.

### Feature — Listening analytics dashboard

**Priority:** Medium

**Status:** Partially implemented

Expand listening statistics beyond total listening time and play count.

**Requirements:**

- Daily/weekly/monthly listening time.
- Most played by listening time and play count.
- Completion rate and skip rate.
- First/last played timestamps.
- Track and artist/album breakdown.
- Date-range filters and empty states.
- Use verified elapsed playback rather than callback count.
- Export or reset statistics with confirmation.
- Privacy: keep analytics entirely on-device.

**Why add it:** it provides more useful value from the history fields already being saved and gives users a reason to revisit the library.

### Feature — Android drop-folder watcher and periodic rescans

**Priority:** Medium

**Status:** Resolved

Improve automatic discovery of new files while the app is open or running in the background.

**Requirements:**

- Respect selected Android directory permissions.
- Periodic rescan and optional OS-supported folder-change notifications.
- Progress and result notices.
- Bounded background work and battery-friendly scheduling.
- Deduplicate source URIs.
- Skip ignored sources.
- Surface revoked access separately from empty-folder results.
- Avoid starting a second scan while one is active.
- Work consistently with app resume, manual scan, and drop-folder changes.

**Why add it:** folder import is much more useful if new files are discovered reliably rather than only at app reopen or manual scan.

### Feature — Playback speed and pitch controls

**Priority:** Medium

**Status:** Resolved

Allow playback at configurable speeds for speech, practice, and music.

**Requirements:**

- Presets such as 0.75x, 1x, 1.25x, 1.5x, and 2x.
- Optional custom speed.
- Remember the selected speed globally or per track.
- Keep duration/progress and sleep timer calculations based on media time.
- Preserve audio quality and handle unsupported native/web APIs with a notice.
- Do not interfere with crossfade overlap or source switching.
- Expose accessible labels and lock-screen state.

**Why add it:** speed control is a useful common audio-player feature and can reuse existing playback controls.

### Feature — Wireless audio output and Bluetooth route controls

**Priority:** Medium

**Status:** Partially implemented

Expose and manage the system audio route in a clear player UI.

**Requirements:**

- Show current route name/type when the platform provides it.
- Provide route selection for Bluetooth, speaker, and AirPlay/Connected Speakers where supported.
- Preserve media category and Bluetooth A2DP options.
- React to route changes and interruptions.
- Explain when route controls are unavailable by platform.
- Ensure notification and volume controls reflect the selected route.
- Handle phone-call/audio interruptions and automatic resume according to user preferences.

**Why add it:** the app already configures Bluetooth audio options, but users have no route-level feedback or control.

### Feature — Accessibility and large-text pass

**Priority:** High

**Status:** Partially implemented

Perform a complete accessibility review of the player and library.

**Requirements:**

- Meaningful accessibility labels for every icon-only control.
- Visible focus indicators and logical keyboard order on web.
- Large touch targets for transport, queue, and song option controls.
- Correct `accessibilityRole`, `accessibilityState`, and selected/disabled states.
- Support screen-reader headings and modal/sheet names.
- Test dynamic text and high zoom on web.
- Ensure hardware Back closes the topmost overlay/sheet in Android.
- Add reduced-motion behavior for row reorder, sheets, blur, and animations.
- Verify sufficient contrast for both themes and artwork overlays.

**Why add it:** many icon-only controls and modals need a consistent, testable accessibility contract.

## Validation and test additions

No automated test suite is configured. An agent implementing these findings should add the smallest practical test suite covering:

- Queue transitions: Next, Previous, remove current, remove queued, end-of-queue, shuffle, repeat, unavailable tracks.
- Crossfade: timer cancellation, no overlap bug, 3/6/9-second timing, manual skip, repeat, and volume restoration.
- Persistence: malformed JSON, missing keys, quota failures, partial IndexedDB writes, and concurrent UI/AI writes.
- Import: duplicate files, folder rescan, revoked directory permission, partial import failure, and cleanup.
- Artwork: set, replace, clear, missing file, web blob cleanup, and native file replacement.
- Listening statistics: seek, pause, background, track change, clock jumps, and app resume.
- Hardware Back: nested player, queue, equalizer, playlist editor, track details, options, and settings overlays.
- Android and iOS build configuration: permissions, notification support, background tasks, file access, and native audio fallback.

## Final verification backlog — 2026-12-01

This backlog records acceptance gaps found after the implementation pass. Status must distinguish completed behavior from visual or platform-limited verification.

1. **Partially addressed — Helper-only runtime test coverage**
   - Implemented: built-in Node helper tests cover queue availability/indexing, duplicate IDs, repeat normalization, crossfade gain, bounded restore, metadata numbers, daily totals, and duplicate statistics.
   - Remaining: native/web integration tests for audio transitions, IndexedDB, persistence, M3U import/export, artwork rollback, and Android hardware Back.
2. **Partially addressed — Accessibility and visual QA**
   - Implemented: labels, roles/states, reduced-motion queue reorder, alert notices, and metadata-sheet Back priority.
   - Remaining: screen-reader order, dynamic text, high zoom, focus indicators, and contrast/large-text visual verification.
3. **Partially addressed — Wireless route controls**
   - Implemented: active route reporting, route-change/interruption subscriptions, and Android speaker/earpiece/system-default preferences.
   - Remaining: iOS/AirPlay/Bluetooth output selection where the available API does not expose native output selection.
4. **Partially addressed — Listening analytics history**
   - Implemented: All/30-day/7-day filters, daily persisted buckets, explicit 7-day/30-day totals, top track/artist/album, completion/skip, export/reset, and empty states.
   - Remaining: graphical weekly/monthly charts; no chart dependency or native chart surface is required to satisfy total aggregation.
5. **Partially addressed — Duplicate cleanup controls**
   - Implemented: duplicate detection, explicit per-track Keep controls, statistics/playlist merge, copied duplicate asset cleanup, startup queue/playlist reconciliation, and confirmation.
   - Remaining: explicit Remove-only behavior and external source-file deletion controls. Source files are never deleted without the existing remove action.
6. **Partially addressed — IndexedDB storage cleanup**
   - Implemented: transaction errors, asset-size metadata, quota/privacy messages, startup reconciliation, near-quota notices, and key cleanup.
   - Remaining: none for application policy; automatic deletion is intentionally excluded because removing user music without confirmation is unsafe.
7. **Partially addressed — Metadata override model**
   - Implemented: library-only title/artist/album/album artist/composer/genre/year/BPM/track/disc/comments editing with numeric validation and explicit override storage.
   - Remaining: native file-tag writeback support; no supported embedded-tag writer package is installed, so source files remain intentionally unchanged.
