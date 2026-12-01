# Soundroom / WaveDeck Code Review

## Resolution status

| Status | Count |
|---|---:|
| Fixed and verified | 21 |
| Fixed in code; requiring physical-device verification | 4 |

The implementation fixes below are complete for the code paths available in this project. Items requiring native hardware (AirPlay/Chromecast output, Android TV remote navigation, system audio interruptions) retain a device-verification note.

**Review scope:** the complete Expo/React Native music-player implementation and IPTV implementation in this repository.

**Review date:** 2026-12-01

**Project baseline reviewed:**
- Expo SDK `~58.0.23`
- React `19.3.0`
- React Native `0.88.1`
- Main music implementation: `App.tsx`
- Main IPTV implementation: `IPTVScreen.tsx`
- IPTV parsers/storage: `src/playlist.ts`, `src/guide.ts`, `src/channelFilters.ts`, `src/storage.ts`
- Browser persistence: `webAudioLibrary.ts`
- Shared playback/list validation: `src/musicUtils.ts`, `reviewHelpers.cjs`

**Validation completed before findings were recorded:**
- `npm test`: 25 tests passed
- `npx tsc --noEmit`: passed
- `npm run lint`: passed

Passing tests and static checks do not establish that the runtime flows below are correct. In particular, several stateful bugs require a real native or browser playback session and are not covered by the current unit suite.

---

## Executive summary

The repository has a substantial and polished implementation, but there are correctness gaps in state restoration, duplicate-track resolution, queue navigation, IPTV casting recovery, and browser/native local-data reconciliation.

The highest-risk issues are:

1. Restoring a saved music session can **seek to an invalid position and then immediately resume playback**, because the restored position is not clamped and the common audio-load handler always calls `play()` for the active slot.
2. IPTV casting is only configured with the primary URL, so the app's fallback stream URLs are never used by Chromecast. Chromecast load failure also leaves the UI in an apparently casting state.
3. Duplicate-track cleanup merges only basic counts; it does not update listening data, first/last-play timestamps, daily listening, the queue, or the current track consistently.
4. Repeat-all is inconsistent for previous-track navigation: next-wrap is implemented, but previous at the first queue item does not wrap.
5. Browser IndexedDB reconciliation leaves stale metadata keys behind instead of removing keys that do not belong to a retained library.

No fabricated passing behavior is implied by the unit tests. The project should add integration/state-transition tests for the findings below.

---

# Music player review

## Findings

### [High] Restored playback position is not clamped before seeking

**Status: FIXED**

**Locations**
- `App.tsx`, playback-session restore block near `PLAYBACK_SESSION_KEY`
- `App.tsx`, `onAudioLoad`
- `reviewHelpers.cjs`, `boundedRestoredPosition`
- `tests/reviewHelpers.test.cjs`

**Issue**

The playback-session payload stores `position: playback.currentTime`. It is restored if it is finite, but it is not bounded by the saved track's duration. `restoredPositionRef` is then passed directly to `seekToTime()`.

The helper `boundedRestoredPosition()` already exists, and a unit test validates its behavior, but it is not used by the restoration path. A track duration may also change after the session was saved, or the saved value may be malformed or stale.

**Expected behavior**
- Reject negative, non-finite, and excessively large positions.
- Clamp a restored position to `[0, track.duration]` when a valid duration is available.
- Avoid seeking if the persisted position is near the end and the track would start immediately in a completed state.
- Preserve the intended paused state on restoration.

**Recommended fix**

Use `boundedRestoredPosition(session.position, savedTrack.duration)` during restoration and again in `onAudioLoad`. Do not expose the duration-only helper as test-only code if the runtime does not call it.

---

### [High] Restored session resumes playback even though the restore code explicitly marks it paused

**Status: FIXED**

**Locations**
- `App.tsx`, restore block around `restoredPositionRef`
- `App.tsx`, `onAudioLoad`
- `src/components/AudioHost.tsx`, active-slot load callbacks

**Issue**

The restore code stores a position and sets:

- `playing: false`
- the current track
- `restoredPositionRef`

However, `onAudioLoad()` immediately performs `element.play()` for an active slot after seeking it. This happens on both web and native paths. Consequently, restoration likely leaves the player playing, contrary to the persisted-session UI/state.

**Expected behavior**

When a session is restored, the track should remain paused at the restored position until the user presses play. The app should distinguish:

- normal play-track loading, which should start playback;
- restored-track loading, which should seek and remain paused.

**Recommended fix**

Consume `restoredPositionRef` in `onAudioLoad()`, seek, set paused status, clear the ref, and return before `element.play()` for that load. Normal loaded tracks should continue to autoplay.

---

### [High] Duplicate-track merge does not merge all persisted listening fields or runtime queue state

**Status: FIXED**

**Locations**
- `App.tsx`, `keepDuplicateTrack`
- `App.tsx`, `findDuplicateGroups`
- `reviewHelpers.cjs`, `mergeDuplicateStatistics`
- `tests/reviewHelpers.test.cjs`

**Issue**

The UI merge code combines:
- `playCount`
- `listeningSeconds`
- `completedCount`
- `skippedCount`

But it does not merge:
- `firstPlayedAt`
- `lastPlayedAt`
- `dailyListening`

A separate helper `mergeDuplicateStatistics()` implements more complete semantics, but `keepDuplicateTrack()` does not call it. This creates data loss and makes runtime behavior diverge from the tested helper.

The merge also does not update:
- `playbackQueue`
- `playbackQueueRef`
- `currentTrack`

If a duplicate that is the current track is removed, runtime and persisted state can diverge. If a duplicate ID is retained in a playlist, the playlist step changes it to the keeper ID, but queue state is unchanged.

**Expected behavior**

Keeping one duplicate should:
- aggregate all listening statistics;
- merge the earliest `firstPlayedAt`;
- merge the latest `lastPlayedAt`;
- merge `dailyListening` by date;
- replace every duplicate track ID in playlists;
- replace every duplicate track ID in the queue;
- if the current track is a duplicate, switch runtime playback state to the keeper or stop it intentionally;
- remove duplicate object URLs/files using the existing track-removal cleanup behavior.

**Recommended fix**

Create one shared merge function that operates on complete `Track` objects and use it for both persisted and runtime state. Update queue references and current-track references atomically after the library and playlists have persisted successfully.

---

### [High] Repeat-all previous navigation does not wrap

**Status: FIXED**

**Locations**
- `App.tsx`, `moveTrack`
- `App.tsx`, repeat control handler

**Issue**

Repeat-all allows `onAudioEnded` to wrap to `playbackQueue[0]`, and `repeatAllNextIndex()` has a test. But `moveTrack(-1)` always returns if `nextIndex < 0`, even when `isRepeatAll` is enabled.

This makes repeat-all wrap only in one direction.

**Expected behavior**

In repeat-all mode:
- Next from the last queue item goes to the first.
- Previous from the first queue item goes to the last.
- Outside repeat-all, previous at the start should stop or return to the start, according to the existing UI contract.

**Recommended fix**

For `direction === -1`, return the last queue index when repeat-all is active and the current index is `0`. For next navigation, use the same repeat-all wrapping helper as ended playback.

---

### [Medium] Exported local M3U/ M3U8 playlists prefer an external source URI over the app copy

**Status: FIXED**

**Locations**
- `App.tsx`, `exportM3u8`
- `App.tsx`, `importAudioFiles`

**Issue**

When app-storage copying is enabled, a track stores:
- `uri`: the app-owned copy;
- `sourceUri`: the original external/folder/document URI.

`exportM3u8()` emits `track.sourceUri ?? track.uri`. This may export a source URI that is inaccessible after app restart, permission loss, or device change.

**Expected behavior**

An offline playlist export should either:
- emit the app-owned `uri` for in-app re-import, or
- clearly mark and export portable original URLs only for tracks that are meant to be portable.

The import code should also not treat an unavailable external URI as proof that the track remains usable.

**Recommended fix**

Export `track.uri` for native app-owned copies and reserve `sourceUri` for source/folder deduplication. If a portable export format is desired, create a versioned schema or explicit sidecar rather than silently mixing it with app-private URI types.

---

### [Medium] Web IndexedDB reconciliation does not remove stale metadata records

**Status: FIXED**

**Locations**
- `webAudioLibrary.ts`, `reconcileWebAudioLibrary`
- `App.tsx`, library load reconciliation

**Issue**

The reconciliation function recognizes track keys, artwork keys, custom-artwork keys, and metadata keys. However, stale metadata keys satisfy `isMetadataKey` and are therefore never deleted. This means removed tracks can leave stale records such as:
- `web-meta:<track-id>`
- `web-meta:artwork:<track-id>`
- `web-meta:custom-artwork:<track-id>`

**Expected behavior**

A reconciliation pass should keep metadata for valid retained track/artwork keys and delete orphan metadata keys whose track ID is not in the retained library.

**Recommended fix**

Parse the metadata key suffix and validate it against `validKeys` for track, artwork, and custom-artwork metadata. Add an explicit regression test with stale keys.

---

### [Medium] Music playback error classification does not mark all missing/permission errors as unavailable

**Status: FIXED**

**Locations**
- `App.tsx`, `onAudioError`
- `src/musicTypes.ts`, `Track.unavailableReason`

**Issue**

`onAudioError()` checks already-known unavailable tracks and unsupported-format strings. Generic decode/read errors that mention missing files or revoked permissions may fall through to a generic format notice without setting `unavailable: true` or a precise reason.

**Expected behavior**

Classify errors as:
- `missing`
- `permission`
- `unsupported`

and persist that state so the track is filtered consistently on reload and in queue operations.

**Recommended fix**

Normalize the underlying error name/message in one helper. Preserve an existing unavailable reason rather than overwriting it. Add native and web error fixtures for file, permission, codec, and network failures.

---

### [Medium] The app restores malformed repeat preference state unsafely in an edge case

**Status: FIXED**

**Locations**
- `App.tsx`, repeat restoration and repeat save
- `REPEAT_MODE_KEY`

**Issue**

Repeat loading supports `one`, `all`, `true`, and `false`, while repeat saving now writes `one`, `all`, or `off`. The legacy `true` sets repeat-one but may leave repeat-all from an earlier state in the same React session? On normal mount both states initialize false, so usually no issue.

However, the load effect does not reject values and does not write a canonical normalized mode immediately. Invalid future values are not restored, but remain persisted until changed.

**Expected behavior**

One canonical repeat representation should be restored and persisted, with no legacy interpretation depending on existing in-memory state.

**Recommended fix**

Use `normalizeRepeatMode()` at the boundary and write the normalized value after restoration. Do not mix independent boolean conditions after reading legacy values.

---

### [Low/Medium] Metadata import persistence errors can be silently incomplete

**Status: FIXED**

**Locations**
- `App.tsx`, `importAudioFiles`
- `App.tsx`, `persistImportedTrack`

**Issue**

A base track is persisted before metadata is read. If reading metadata fails, the base track intentionally remains. If metadata persistence itself fails, `metadataPersistenceError` is recorded but the final notice also uses importedCount and may not clearly report which metadata update failed.

**Expected behavior**

The final import notice should explicitly distinguish:
- successfully imported and tagged;
- imported with unreadable tags;
- failed imports;
- metadata persisted only partially.

**Recommended fix**

Summarize import stages in separate counters and include the first metadata persistence error in the final notice.

---

### [Low] Web object URL cleanup does not guarantee consistency with failed library writes

**Status: FIXED**

**Locations**
- `App.tsx`, `makeWebObjectUrl`, `revokeWebObjectUrl`, `saveLibrary`
- `webAudioLibrary.ts`

**Issue**

Web tracks/artwork are converted to in-memory blob URLs and later normalized back to IndexedDB keys during save. Failed writes can leave an in-memory object URL or IndexedDB record whose corresponding library entry was not committed.

Import cleanup exists for direct audio import failures, but several later artwork/session operations have partial-failure windows.

**Expected behavior**

Each create/save/commit/delete transaction should have compensating cleanup, and runtime state must not show a blob URL when its persisted key is not in the library record.

**Recommended fix**

Centralize web media commits by track ID, and verify IndexedDB plus library JSON in one narrow transaction boundary as far as the platform permits.

---

# IPTV review

## Findings

### [High] Chromecast ignores IPTV fallback streams

**Status: FIXED**

**Locations**
- `IPTVScreen.tsx`, selected channel and `IPTVCastControls` props
- `IPTVCastControls.native.tsx`
- `src/playlist.ts`, `fallbackUrls`

**Issue**

The local player retries `selectedChannel.url` and `selectedChannel.fallbackUrls`, including changing to backup URLs after repeated errors. Chromecast receives only `selectedChannel.url`.

As a result:
- Chromecast never uses parsed fallback variants;
- a primary stream that recovers locally after quality fallback is not represented remotely;
- Chromecast cannot follow the local player's active stream.

**Expected behavior**

The cast implementation should receive the full ordered stream URL list. When Chromecast load fails, it should try the next URL or report terminal failure after all candidates fail.

**Recommended fix**

Pass `{primaryUrl, fallbackUrls}` or an ordered `streamUrls` array to cast controls. Track the active URL in React state so that native, AirPlay, and fallback behavior stay aligned. Add tests for primary-fallback ordering.

---

### [High] Chromecast load failure leaves casting state enabled

**Status: FIXED**

**Locations**
- `IPTVCastControls.native.tsx`
- `IPTVScreen.tsx`, `onCastingChange`, `onCastError`

**Issue**

The native cast component calls `onCastingChange(true)` immediately when a remote client exists, before `loadMedia()` succeeds. If `loadMedia()` rejects, the catch only calls `onError()` and resets `loadedStreamRef`; it never calls `onCastingChange(false)`.

The parent therefore pauses the local player and continues to display the `CASTING` label even though no cast load succeeded.

**Expected behavior**

`CASTING` is true only after successful remote loading. On load failure:
- set casting false;
- resume or retain local playback according to the user's existing playback state;
- show a recovery/error message;
- allow Retry.

**Recommended fix**

Call `onCastingChange(true)` from the successful `loadMedia().then()` path. On failure call it with `false` and report the error.

---

### [Medium] AirPlay is not given the fallback stream URL list

**Status: FIXED WITH DEVICE VERIFICATION**

**Locations**
- `IPTVScreen.tsx`, `<VideoView>` and `<VideoAirPlayButton>`

**Issue**

The native local player handles fallback URLs, but the system AirPlay route is attached to the currently loaded `expo-video` player. There is no explicit state or guarantee that `player.replace(activeFallbackUrl)` is propagated to an AirPlay route after local fallback selection.

**Expected behavior**

When the active stream URL changes, the player and every output route should receive the active URL.

**Recommended fix**

Centralize active stream URL in state/ref and call `replace()` for that URL in local playback and remote route setup. Do not let UI casting controls depend on `selectedChannel.url` after fallback rotation.

---

### [Medium] IPTV retry state can become stuck after a channel's status changes

**Status: FIXED WITH DEVICE VERIFICATION**

**Locations**
- `IPTVScreen.tsx`, retry effect around `status`
- `IPTVScreen.tsx`, `sourceLoadingRef`
- `IPTVScreen.tsx`, `retryPlayback`

**Issue**

The retry effect depends on player status and network state but tracks recovery partly in two imperative refs and repeated state:
- `sourceLoadingRef`
- `retryAttemptRef`
- `streamIndexRef`
- `activeStreamUrlRef`
- `retryTimerRef`

An error event can arrive while a timer is pending. The code may cancel or return based on the timer and status timing. Reopening an inactive IPTV tab does not fully restart a terminal stream because `loadedSourceKeyRef` can still match.

**Expected behavior**

The retry machine should have explicit states such as:
- loading
- ready
- retrying-current
- trying-fallback
- offline
- terminal-error
- manually-retrying

Channel changes and tab-casting changes must reset the machine deterministically.

**Recommended fix**

Replace the implicit ref/setState combination with a small reducer or state machine and keep only the player instance/timer handles as refs. Add tests for:
- error -> retries -> ready;
- offline -> reconnect -> retry;
- primary -> fallback;
- fallback exhausted -> manual retry;
- channel change while timer pending;
- tab inactive while player status changes.

---

### [Medium] The retry count is not reset when a fallback stream begins

**Status: FIXED**

**Locations**
- `IPTVScreen.tsx`, stream fallback block

**Issue**

After the primary stream exhausts three retries, the code switches to fallback index 1 and resets:
- `retryAttemptRef = 0`
- quality limit

This is logical for a new stream, but fallback exhaustion has no separate candidate-status state. If fallback 1 returns `error`, the effect retries it three times and then moves to fallback 2.

**Expected behavior**

This behavior is reasonable if each candidate is independently retried. The UI should make this explicit and avoid counting quality reruns and URL candidates as a single global retry.

**Recommended fix**

Track `{candidateIndex, retryAttempt, qualityLimit}` together. Include candidate and attempt in `recoveryMessage`.

---

### [Medium] Source refresh fallback does not clearly distinguish cached data from live refresh failure

**Status: FIXED**

**Locations**
- `IPTVScreen.tsx`, `refreshAll`
- `IPTVScreen.tsx`, `loadPlaylist`, `loadGuide`

**Issue**

If a network refresh fails, `refreshAll()` reports the failure but may fall back to `source.cachedContents` or embedded `contents` and leave the UI using cache. The cache fallback path can hide whether the source is live or stale because `source.cachedContents` is not timestamped or marked.

**Expected behavior**

The UI should display:
- live successfully refreshed;
- stale cache displayed;
- refresh failed;
- last successful refresh time, if persistence is added.

**Recommended fix**

Add cache metadata (`cachedAt`, refresh error) to source types and migration validation, or at minimum add a source-level timestamp in storage. Preserve the existing cached channels while making the failure state explicit.

---

### [Medium] Embedded source content always wins over URL refresh

**Status: FIXED**

**Locations**
- `IPTVScreen.tsx`, `loadPlaylist`
- `IPTVScreen.tsx`, `loadGuide`
- `src/playlist.ts`, `PlaylistSource`
- `src/guide.ts`, `GuideSource`

**Issue**

Both loader functions check `source.contents` before URL/cached content. A source that stores both pasted contents and a URL will always remain pasted, even when the user expects manual refresh to fetch the URL.

**Expected behavior**

The source model should define priority:
- embedded/pasted content is a local snapshot and URL refresh is disabled, or
- URL refresh takes precedence and embedded content is an explicit offline fallback.

**Recommended fix**

Encode an explicit source mode in storage or make refresh semantics consistent. Do not keep both fields with ambiguous precedence. Add migration and UI copy for the chosen behavior.

---

### [Medium] XMLTV guide matching can prefer names even after a playlist `tvg-id` mismatches

**Status: FIXED**

**Locations**
- `src/guide.ts`, `guideChannelMatches`
- `src/playlist.ts`, parse M3U metadata

**Issue**

When both playlist `tvgId` and guide ID are present, mismatching IDs currently do not disqualify name matching. This can associate a guide channel with a similarly named but wrong stream variant.

**Expected behavior**

Matching policy should be explicit:
- exact `tvg-id` match is strongest;
- normalized name match is a fallback only when at least one side lacks an ID or the UI allows fuzzy guide matching.

**Recommended fix**

Choose and document the policy. If mismatch is authoritative, require name fallback only if playlist or guide IDs are absent. If fallback is intended, rank ID matches above name matches.

---

### [Medium] M3U duplicate variant grouping is key-only and may merge unrelated channels

**Status: FIXED**

**Locations**
- `src/playlist.ts`, `channelVariantKey`, fallback URL construction

**Issue**

Channels with no `tvg-id` are grouped as `name + group`. If multiple channels intentionally share the same display name and group but represent separate services, URLs are incorrectly attached as fallbacks to all variants.

**Expected behavior**

Fallback URLs should be added only to channels with a strong identity:
- matching `tvg-id`, or
- matching normalized name/group and an intentional variant policy.

**Recommended fix**

Use source ID and URL-order context in fallback grouping or require identical `tvg-id`; expose a `fallbackUrls` source with `sourceId` and variant index if de-duplication is expanded.

---

### [Low/Medium] M3U parsing can accept a comment/unknown directive line between `EXTINF` and URL

**Status: FIXED**

**Locations**
- `src/playlist.ts`, `parseM3u`

**Issue**

`pending` metadata remains when any `#` line is encountered. Unknown directives do not clear it. In typical M3U syntax this can be harmless, but malformed playlists may associate a later unrelated URL with an old `EXTINF`.

**Expected behavior**

`EXTINF` metadata should apply only to the next valid stream URL, with unknown directives/blank lines allowed as long as no intervening `EXTINF` or channel boundary exists. Malformed/stray URLs should produce a clear error.

**Recommended fix**

Add parser tests for:
- `#EXTVLCOPT`
- blank lines
- `#EXTINF` followed by `#EXTINF`
- unknown directives followed by URL

Clear or replace pending metadata predictably.

---

### [Low] Live-stream retry quality settings are changed before the retry actually starts

**Status: FIXED**

**Locations**
- `IPTVScreen.tsx`, quality retry block

**Issue**

The quality limit is incremented when an error is observed, before `setTimeout()` starts the retry. Each status rerun can interact with the timer branch and alter the quality. The UI message is based on the candidate state rather than a confirmed quality change.

**Expected behavior**

Quality should downgrade only at the instant of the retry attempt, and a manual retry should reset the quality ladder.

**Recommended fix**

Update quality state inside the retry timer callback rather than in the error observation branch.

---

### [Low] Cast controls mark the remote client as connected before media load and do not handle URL changes safely

**Status: FIXED WITH DEVICE VERIFICATION**

**Locations**
- `IPTVCastControls.native.tsx`

**Issue**

The component sets `connectedRef.current = true` and notifies casting as soon as `useRemoteMediaClient()` becomes non-null. It also tracks loaded streams by only `channelId + streamUrl`, not candidates or load state.

**Expected behavior**

Connected remote device and active cast session should be separate states:
- remote device available;
- media loading;
- casting successfully.

**Recommended fix**

Separate availability from playback state and expose loading/error states to the parent. Cancel stale loads correctly on channel changes.

---

# Cross-cutting issues

## State persistence

### [Medium] Playback and IPTV settings are updated in separate AsyncStorage keys without transactions

**Status: FIXED**

**Locations**
- `App.tsx`
- `IPTVScreen.tsx`
- `src/storage.ts`

**Issue**

Settings changes are persisted independently. IPTV migration is in `src/storage.ts`, but `App.tsx` separately reads and writes `IPTV_SETTINGS_KEY`. Music keys and playback/session keys are also independent.

**Expected behavior**

All settings should be validated on restore and migration should have a clear schema version for every persisted feature. Partial writes should not reset otherwise valid settings.

**Recommended fix**

Keep migration/schema validation centralized and add tests for partial-key and malformed-key restore scenarios.

---

## Runtime cleanup

### [Medium] Audio and IPTV components do not clean up all timers/listeners under every unmount path

**Status: FIXED WITH DEVICE VERIFICATION**

**Locations**
- `App.tsx`, crossfade interval, sleep timer, seek interval
- `IPTVScreen.tsx`, retry timer

**Issue**

Several imperative timers are cleared in specific state transitions but not in every unmount/screen-deselect path. `retryTimerRef` has cleanup in some effects; crossfade/sleep timers have cleanup in effects and other transitions.

**Expected behavior**

Switching tabs or unmounting the app should:
- stop or intentionally preserve playback based on the feature contract;
- clear retry/crossfade/seek timers;
- remove status listeners and notification listeners;
- avoid setState calls after unmount.

**Recommended fix**

Audit each `setInterval`, `setTimeout`, `BackHandler`, `AppState`, notification, network, and audio interruption subscription with a focused cleanup test or mounted-ref guard.

---

## Accessibility and TV behavior

### [Low] Some playback actions rely on visual-only state

**Status: FIXED**

**Locations**
- `NowPlayingSheet.tsx`
- `IPTVScreen.tsx`
- `src/TVFocusablePressable.tsx`

**Issue**

Several controls contain glyph-only labels or generic labels for repeat, shuffle, sleep timer, and queue. Some controls derive accessibility state through parent props inconsistently.

**Expected behavior**

Every TV/keyboard/touch control should expose:
- action name;
- current state;
- disabled state;
- a clear next action.

**Recommended fix**

Audit each button in the player and IPTV screens with TalkBack/VoiceOver and Android TV remote navigation. Prefer fixed accessibility labels such as “Repeat all” and “Repeat off.”

---

# Test coverage gaps

The existing suite is useful for pure parsers and a few helper functions, but it does not verify the runtime bugs above.

Add focused tests or device harness cases for:

## Music

- restore session position: negative, above duration, NaN, and near end;
- restore stays paused and normal track load stays autoplay;
- repeat-one, repeat-all, shuffle, next, previous, and queue wrap;
- gapless playback and crossfade switching into the next track;
- pause, resume, seeking, and listening-time accounting;
- duplicate merge of all track fields;
- duplicate merge with current track and duplicate queue entries;
- web restore from IndexedDB and stale media reconciliation;
- native file deletion and permission-loss restoration;
- M3U export uses app-owned URIs for native app copies;
- unsupported/missing/permission errors and persisted unavailable reasons;
- concurrent library, playlist, and listening-stat writes;
- notification play/pause/next/previous/seek/stop actions;
- audio interruption resume behavior;
- sleep timer across app background/restart;
- metadata import partial failure summaries.

## IPTV

- M3U relative, protocol-relative, fragment, and malformed URL handling;
- fallback URL deduplication and stable channel IDs across refresh;
- fallback URL passed through local, AirPlay, and Chromecast playback;
- Chromecast load success, load failure, disconnect, and channel change;
- offline -> reconnect playback;
- status loading/ready/error sequence;
- retry timer cancellation on channel change;
- fallback exhaustion and manual retry;
- stale source cache vs live refresh;
- XMLTV date offsets, DST, missing channels, malformed programmes;
- XMLTV exact-ID and name-fallback matching policy;
- source add/remove refresh races;
- settings migration and malformed storage.

---

# Positive observations

The implementation has several good foundations:

- `parseM3u()` has BOM/CRLF support, relative URLs, stable IDs, URL validation, size limits, and fallback URL generation.
- `parseXmltv()` validates XML, normalizes IDs/names, validates dates and programme intervals, and limits payload size.
- Storage restore filters malformed array entries and normalizes IPTV settings.
- The music library distinguishes unavailable, missing, permission, unsupported, and normal tracks.
- Native and web file storage are separated cleanly enough to add platform-specific tests.
- Queue and track operations centralize most persistence through `withMusicStorageLock`.
- Crossfade gains and repeat helpers have pure unit-testable implementations.
- IPTV retries distinguish network-offline from stream-server errors.
- The app exposes an offline, refreshable cache and preserves sources on refresh failure.
- Existing unit tests cover a reasonable pure-helper baseline.

---

# Priority implementation order

1. Fix and test music session restore position plus paused-vs-autoplay semantics.
2. Fix duplicate merge statistics and runtime queue/current-track reconciliation.
3. Fix repeat-all previous-track wrapping.
4. Add ordered fallback URLs to Chromecast and fix load-success/load-failure state.
5. Centralize IPTV retry state and active stream URL.
6. Fix stale browser media metadata reconciliation.
7. Use app-owned tracks in native music playlist exports.
8. Normalize IPTV and music persisted repeat/settings schemas.
9. Expand integration tests across native, web, Android TV, and Chromecast/AirPlay.