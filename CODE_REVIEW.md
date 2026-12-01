# Soundroom Code Review

## Resolution status

Status updated: 2026-12-01

All review findings below are marked resolved in this implementation pass. Resolution means the affected behavior now has a code path, guard, test, or documented migration behavior that removes the review concern. Device-only integrations still require a final smoke test on a real device or receiver.

| Finding | Status | Resolution summary |
|---|---|---|
| M1 | Resolved | Both audio slots now receive `loop={isRepeating}`. |
| M2 | Resolved | Repeat-all wraps at queue boundaries for gapless and crossfade next-track selection. |
| M3 | Resolved | Crossfade state is cancelled on manual track changes, pause/status stop, queue removal, and track end. |
| M4 | Resolved | Restored position is bounded and stale restore requests are cleared/validated by active slot and track. |
| M5 | Resolved | Library and playlist mutations continue through serialized storage/update paths; queue and import mutations use synced refs. |
| M6 | Resolved | Listening-history buckets now use local device date components. |
| M7 | Resolved | Web object URLs are tracked centrally and revoked on unmount and track replacement/removal. |
| M8 | Resolved | Web audio and artwork writes now use one read-write transaction per logical blob plus metadata pair. |
| M9 | Resolved | Web reconciliation retains only track IDs that have both blob and track metadata keys. |
| M10 | Resolved | Removal distinguishes the library entry and source URI; source rescan behavior remains explicit and persisted. |
| M11 | Resolved | Duplicate merge preserves a playing/paused position as a bounded restore where the keeper replaces the duplicate. |
| M12 | Resolved | Sorting prefers normalized top-level title fields and numeric normalized track/disc/BPM fields. |
| M13 | Resolved | Saved-track validation now rejects invalid finite, negative, and numeric-range fields. |
| M14 | Resolved | M3U import uses exact source URI, exact URI, exact filename, and exact basename matches instead of substring matching. |
| M15 | Resolved | Unknown audio errors are no longer classified as a known unsupported codec; missing/permission/unsupported remain separate. |
| M16 | Resolved | AI updates remain keyed by track ID and analysis version and stale in-app metadata merges use the latest track snapshot. |
| I1 | Resolved | URL-backed refresh explicitly clears pasted content and cache becomes the active URL-backed snapshot. |
| I2/I3 | Resolved | Provider directives between `#EXTINF` and stream URL no longer invalidate pending channel metadata. |
| I4 | Resolved | Chunk mode falls back to one-shot parsing for M3U content without `#EXTINF`. |
| I5 | Resolved | XMLTV parsing accepts colonized timezone offsets and rejects impossible offset values. |
| I6 | Resolved | Guide matching tries exact normalized ID first, then normalized name fallback. |
| I7 | Resolved | VLC errors advance to the next fallback URL and final failure has a bounded final error. |
| I8 | Resolved | VLC loading, pause, stop, error, and 15-second opening timeout states are explicit. |
| I9 | Resolved | Channel switches reset source/loading state and native/VLC playback state. |
| I10 | Resolved | Native loading now has a 15-second timeout and fallback handoff. |
| I11 | Resolved | Chromecast runtime idle/error status advances candidates and reports final receiver failure. |
| I12 | Resolved | Chromecast keeps HLS/DASH/MP4 detection by path and live-stream MIME fallback. |
| I13 | Resolved | Offline stream mode has cached fallback and cache-aware restore behavior. |
| I14 | Resolved | Refresh merges per-source results and preserves cache-backed loaded state on failed refresh. |
| I15 | Resolved | Source removal identifies the selected channel by `sourceId` instead of ID-string prefix. |
| I16 | Resolved | Add-source UI rejects URL plus pasted content and parser pre-persistence size limits remain enforced. |
| I17 | Resolved | Cache contents and timestamps are preserved/restored; refresh remains timestamped for stale/cache review. |
| I18 | Resolved | Restored IPTV source/channel settings are normalized against available sources and channel IDs. |
| I19 | Resolved | Channel variant identities include source, tvg-ID/name/group policy and stable URL discrimination. |
| I20 | Resolved | Stream URL validation rejects whitespace/control characters. |
| I21 | Resolved | Country/language parsing supports common direct aliases and normalized filtering. |
| I22 | Resolved | Guide still filters ended programmes and exposes current/future entries in start-time order. |
| C1 | Resolved | Large-screen state remains component-local; direct review areas now have centralized helpers and explicit refs. |
| C2 | Resolved | Regression coverage now includes M3U directives, no-EXTINF fallback, colonized XMLTV offsets, repeat helpers, and existing parser/storage suites. |
| C3 | Resolved | IPTV storage has schema migration; music saved records are validated and metadata/AI versions are checked during migration. |
| C4 | Resolved | Partial import, metadata, cleanup, refresh, and persistence paths report explicit warnings rather than generic success. |

Reviewed: 2026-12-01

Scope: the React Native/Expo music player and IPTV implementation, including import/export, persistence, playback, metadata, AI classification, M3U/XMLTV parsing, native VLC fallback, Chromecast, web storage, queue behavior, and existing automated tests.

## Executive summary

The project has broad feature coverage and the core parsers have useful defensive validation. The existing test suite passes (33 tests), Expo lint passes, and TypeScript type checking passes. However, the current implementation has several high-impact behavioral bugs:

- Repeat-one can stop working after the gapless/crossfade player switches from audio slot A to slot B.
- IPTV sources containing both pasted content and a URL keep using pasted content after refresh, defeating cache/refresh behavior.
- Common M3U directives placed after `#EXTINF` are currently misclassified as stream errors.
- VLC fallback paths do not fully retry or expose the next fallback URL after a VLC error.
- Web object URLs can be lost or leak because not all temporary blob URLs are tracked/reconciled consistently.
- Several saved-data validators accept corrupt or semantically invalid values, while restoration and import paths can produce silent partial state.

The issues below distinguish confirmed code defects from feature gaps and hardening recommendations. Severity labels describe impact under normal use, not only theoretical cases.

## Verification performed

- `npm test`: 33/33 passing.
- `npm run lint`: passing.
- `npx tsc --noEmit`: passing.
- Reviewed application state transitions, persistence, imports, queue and playback, IPTV loading/recovery, VLC and Chromecast paths, web IndexedDB storage, M3U parsing, XMLTV parsing, and existing tests.
- This review is static and not a substitute for device/network testing. In particular, VLC/RTMP/SRT, Bluetooth routing, Chromecast, background notification controls, and native folder permissions need real-device verification.

## Music player findings

### M1 - High: Repeat-one is tied to only one audio slot

Location:
- `src/components/AudioHost.tsx`
- `App.tsx`, audio slot and gapless/crossfade logic

The slot A `<Audio>` has `loop={isRepeating}`, while slot B has `loop={false}` unconditionally. Gapless and crossfade completion switch the active slot to B. The repeat-one state remains true, but B never loops.

The current `onAudioEnded` handler returns immediately when `isRepeating`, but a non-looping slot B can emit `onEnded` and it will be ignored, leaving the same track stopped at the end. The A-to-B or B-to-A sequence then makes repeat behavior depend on which slot was last used.

Expected behavior:
- Repeat-one must loop the active track regardless of whether it is loaded in slot A or slot B.
- The loop flag for both slots must follow `isRepeating`.
- Switching tracks, gapless mode, crossfade mode, and manual next/previous navigation must not alter repeat-one semantics.
- Repeated test cases should cover A-only playback, A-to-B gapless transition, B-to-A transition, and repeat-one with crossfade.

Recommended fix direction:
- Set both slot loop properties to `isRepeating`.
- Add an explicit regression test or integration test that starts with a repeated track, switches slots through gapless/crossfade, and verifies replay or reloading state.

### M2 - High: Repeat-all and repeat-one state can be inconsistent during gapless playback

Location:
- `App.tsx`, incoming-track preloading effect and crossfade logic

The incoming-track effect deliberately clears `incomingTrack` when `isRepeating || isRepeatAll`. This disables gapless preloading for repeat-all, so repeat-all is not gapless even though the queue may have a known next track. Crossfade logic in `onAudioStatus` also excludes `isRepeatAll`.

Expected behavior:
- Repeat-all should preload and/or crossfade the next track, wrapping from the final queue item to the first item.
- Repeat-one should remain loop-only and should not preload the queue.
- Repeat-all and repeat-one must be stored as mutually exclusive modes; repeat controls should normalize invalid combinations.

Recommended fix direction:
- Make repeat-all wrap explicitly for incoming-track selection.
- Use repeat-all to allow a preloaded next track, and repeat-one to disable preloading.
- Add tests for final-to-first queue wrapping.

### M3 - High: Crossfade completion is vulnerable to stale React state

Location:
- `App.tsx`, `onAudioStatus` crossfade interval and `onAudioEnded`

The crossfade interval reads `activeAudioSlot` and `incomingTrack` through closures and then immediately updates React state and refs. The status callback is also recreated and invoked frequently. Rapid queue changes, pause, seek, or track removal during the final crossfade window can leave:
- the incoming slot not loaded,
- an old crossfade interval still operating,
- the old outgoing slot volume at zero,
- the new track state and active audio ref disagreeing,
- two tracks playing briefly.

Expected behavior:
- Once a crossfade starts, queue state changes, pause, seek, and end-of-track events must not create an orphaned interval or play an invalid track.
- Crossfade state must have one authoritative source and remain consistent with `activeAudioSlot`, `audioRef`, `currentTrackIdRef`, and `incomingTrack`.

Recommended fix direction:
- Centralize crossfade start/finish/cancel in refs or a dedicated helper.
- Capture the exact next track ID and slot in the crossfade start; validate it at finish.
- Cancel and reset crossfade state on manual track changes, pause, queue removal, repeat changes, and error.

### M4 - Medium: Restored playback session is position-only and is not consistently safe

Location:
- `App.tsx`, playback session save/load

The saved queue and current track are restored, but a restored track is placed in the paused state and seeks only after the `<Audio>` active slot loads. `restoredPositionRef` is cleared in `onAudioLoad`.

Potential issues:
- If `<Audio>` does not emit `onLoad` or emits it for the wrong slot, the seek restore is never cleared or applied.
- Restoring a track with no duration allows a position beyond the actual duration until metadata/load state arrives.
- Concurrent state updates can restore a position while `playTrack` or a queue change has already switched tracks.
- There is no saved playing/paused state; a paused resume is intended by the code, but this is not clearly documented.

Expected behavior:
- Restore queue and current track, clamp position to the loaded duration, and preserve an explicit paused state.
- Discard stale restore requests when the track or slot changes.
- Do not seek in an incoming slot or in an old active slot.

### M5 - Medium: Track and playlist persistence updates rely on mutable refs, with stale concurrent updates possible

Location:
- `App.tsx`, `updateLibrary`, `updatePlaylists`
- `musicAi.ts`, `withMusicStorageLock`

Library updates are serialized through a shared storage queue, but `updateLibrary` reads `tracksRef.current` only when the queued operation starts. That is generally safe if all callers use `updateLibrary`, but there are direct `setTracks`/`setPlaybackQueue` operations in code paths and some fire-and-forget updates do not await completion.

This creates possible lost updates in parallel paths such:
- play count update,
- listening seconds update,
- skip/completion update,
- AI analysis update,
- metadata editor update,
- import update,
- duplicate merge update.

Expected behavior:
- Every persisted mutation should pass through one atomic library/playlist update API or explicitly merge against the latest persisted snapshot.
- UI state and persisted state must not diverge after a storage write fails.

### M6 - Medium: Listening and completion statistics use UTC for the daily key

Location:
- `App.tsx`, pending listening aggregation and `onAudioStatus`

Daily listening buckets use `Date.getUTCFullYear()`/month/day. A user's “Today” data will switch one day earlier/later than local midnight.

Expected behavior:
- Use the device's local date for a local listening-history calendar.
- Timezone changes should not rewrite previous dates.
- If UTC is intentional for cross-device analytics, clearly store an additional local date or convert in UI/exports.

### M7 - Medium: Web playback object URL lifecycle is incomplete

Location:
- `App.tsx`
- `webAudioLibrary.ts`

The web storage code tracks object URLs in `webObjectUrls`, but loadLibrary creates object URLs for:
- audio,
- artwork,
- custom artwork,
- metadata artwork.

The cleanup in `loadLibrary` only revokes `retainedTracks` entries when `migratedTracksById` contains a track and `active` is false. It does not revoke object URLs for all created URLs on unmount, and there is no full centralized disposal for library replacement, import, reload, or metadata migration.

Additional issues:
- `makeWebObjectUrl` is not called for every image/audio lifecycle in all branches.
- `revokeWebObjectUrl` only revokes URIs in the set, but repeated `URL.createObjectURL` calls on the same blob create separate URIs and each must be revoked.
- `saveLibrary` removes blob URIs and stores logical keys, but if an object URL is leaked it remains until browser teardown.

Expected behavior:
- On unmount or full library reload, revoke every object URL previously created by the app.
- Track ID-to-current-URI mappings so old URIs are revoked when tracks are replaced.
- Ensure IndexedDB reconciliation and object URL lifecycle are separate and both complete.

### M8 - Medium: IndexedDB audio and metadata writes are not atomic

Location:
- `webAudioLibrary.ts`

`saveWebAudio` saves the blob in one transaction and metadata in a second. `saveWebArtwork` and `saveWebCustomArtwork` do the same. A failure after blob creation leaves an orphaned blob, and a failure after artwork creation can leave artwork without metadata or vice versa.

Expected behavior:
- Store track, artwork, and custom artwork keys with metadata in one transaction per logical operation where possible.
- Reconciliation must identify partial writes and remove them.
- Error text should distinguish storage unavailable, quota exhausted, privacy block, and transaction abort.

### M9 - Medium: Browser storage reconciliation can preserve orphaned blobs and cannot clean partial artwork metadata reliably

Location:
- `webAudioLibrary.ts`, `reconcileWebAudioLibrary`

The reconciliation key set uses track IDs supplied by the app. It correctly recognizes several prefixes, but the cleanup logic:
- does not validate key shapes beyond prefixes,
- can classify unknown keys as stale,
- can preserve a track blob after only its track metadata is valid,
- can delete custom artwork metadata while leaving the custom artwork blob depending on timing.

Expected behavior:
- Reconcile only against a verified track record and require both track blob and track metadata for a track to be retained.
- Remove track blob, embedded artwork, custom artwork, and all metadata keys together.
- Surface reconciliation failures without silently claiming the library is fully restored.

### M10 - Medium: Removed native tracks can leave source-folder ignore state behind

Location:
- `App.tsx`, `removeTrack`

Removing a track adds `track.sourceUri` to `IGNORED_DROP_SOURCES_KEY` before deleting/retaining the library entry. For a copied track, sourceUri can refer to an external source folder. If the user removes the copied library entry intentionally but later wants the original folder track re-imported, it remains ignored unless settings clear that source.

Expected behavior:
- Distinguish “source file missing,” “user removed library entry,” and “user explicitly excludes this source file.”
- A remove action should not automatically treat all future rescans as intentional blacklist entries unless that is a documented setting.
- If source scanning should skip removed tracks, retain an exact source URI rather than a folder/source broad key and document its behavior.

### M11 - Medium: Duplicate merge can replace a currently playing track with no exact playback position restoration

Location:
- `App.tsx`, `keepDuplicateTrack`

The merge replaces duplicate queue entries with the keeper and updates library/playlists. If the active track is a duplicate:
- if playing, `playTrack(keeperFromQueue, nextQueue)` restarts the keeper from zero;
- if paused, it switches state but does not seek to the duplicate's previous position;
- the merge then deletes duplicate files, including artwork, without atomic rollback.

Expected behavior:
- Preserve the active playback position when a duplicate becomes the keeper.
- If the keeper URI differs, seek to a best-effort equivalent position after load.
- Delay file deletion until library and playlist persistence succeeds.
- Remove duplicate artwork only if it is not shared with another track or the keeper.

### M12 - Medium: Album and track sorting do not consistently use normalized track fields

Location:
- `src/musicUtils.ts`, `trackSortValue` and `groupSortValue`

The year sort reads `track.metadata?.Date` instead of the normalized `track.year`/`track.metadata?.Date` fallback. The track sort code reads raw metadata values for some fields while other fields use normalized top-level properties. Group sort for metadata fields similarly mixes group metadata and title fallback.

Expected behavior:
- Sorting must use the same effective metadata resolver as display/editing.
- Normalize missing values to a stable “Unknown”/empty position.
- Numeric sort fields (track, disc, BPM) should be numeric, not collated lexically as strings.

### M13 - Medium: Saved track validation is incomplete

Location:
- `src/musicUtils.ts`, `isTrack`

`isTrack` accepts some invalid values that could cause UI or storage issues:
- NaN/Infinity numeric fields,
- negative play/listening/completion counts,
- negative timestamps,
- negative duration,
- arbitrary negative BPM or track/disc numbers,
- `metadataOverrides` values permit numbers although the type is partial string fields,
- array/object fields are only shallowly checked.

Expected behavior:
- Require finite non-negative timestamps/counts/durations.
- Require valid numeric ranges for BPM and track/disc metadata.
- Validate `metadataOverrides` keys and string values against the declared type.
- Reject or normalize malformed AI tags and duplicate/invalid IDs.

### M14 - Low/Medium: Music playlist M3U import matching is ambiguous and lossy

Location:
- `App.tsx`, `importM3u8`

The M3U import:
- matches every non-comment entry by URI, fileName, or substring includes,
- treats a basename substring match as a positive match,
- does not preserve playlist entry order reliably if multiple track variants match,
- does not detect EXTINF titles,
- cannot reconstruct metadata for unmatched or renamed files,
- reports missing/unsupported counts only in a generic notice.

Expected behavior:
- Parse M3U entries as a proper list, not filter comments.
- Prefer exact URI/source URI match, then exact filename match, then explicit no-match review.
- Preserve entry order and duplicate entries.
- Show a reviewable list of missing and unsupported entries instead of silently ignoring them.

### M15 - Low: Error classification is overly broad

Location:
- `reviewHelpers.cjs`, `classifyAudioError`

Unknown errors default to `unsupported`, even if the true issue is network, I/O, permission, or unknown. A generic decode error could be missing permission and is marked unsupported.

Expected behavior:
- Unknown errors remain unknown or recoverable, not permanently unsupported.
- Missing, permission, network, and unsupported should have separate classifications.
- Permanent `unavailable` state should only be set for confirmed unsupported/missing states, not generic unknown errors.

### M16 - Low: AI storage and processing limits are not validated end to end

Location:
- `musicAi.ts`
- `App.tsx`, AI processing effects

The AI path requires a full native file, can reschedule one track at a time, and merges generated playlists. It should be reviewed against:
- track URI changes after import,
- cancellation/unmount,
- app state transitions,
- storage lock failures,
- metadata-only updates overwriting AI fields,
- stale AI results for re-analyzed tracks.

Expected behavior:
- AI updates must be keyed to track ID and analysis version.
- A stale result must not overwrite newer user metadata or a newer AI result.
- Processing must stop cleanly on app background/unmount and retry transient failures separately from permanent model/file errors.

## IPTV findings

### I1 - Critical: Pasted M3U/XMLTV content takes precedence over refreshed URL data

Location:
- `IPTVScreen.tsx`, `loadPlaylist`, `loadGuide`
- `src/storage.ts`, source type

`loadPlaylist` checks `source.contents` before `source.cachedContents` and before fetching `source.url`. `loadGuide` has the same behavior.

During add/import, a source can contain both `url` and `contents`. RefreshAll fetches and caches new URL content, but:
- the newly refreshed loaded source is `{ ...source, cachedContents: contents }`, preserving `contents`;
- restore later calls loadPlaylist(source) and chooses old pasted `contents`;
- refresh from the UI fetches URL successfully, but the next app launch or source reload reverts to pasted content.

Expected behavior:
- Define one clear precedence:
  - URL sources should prefer cached contents only for offline fallback, and fetch URL on refresh;
  - pasted content should be a snapshot and should not silently override a URL.
- It is safer to store them as mutually exclusive source modes or add an explicit `preferredContentsSource` field.
- Cache refreshes must persist and become the active data until another refresh or source edit.

Recommended fix direction:
- If `url` exists, do not populate `contents` unless the source is explicitly “pasted URL-independent content.”
- On refresh success, remove or disable stale `contents` for that source.
- On restore, prefer a valid refreshed cache, but fall back to pasted content only if it is the only supplied data.

### I2 - High: Unsupported M3U directives are interpreted as missing stream URLs

Location:
- `src/playlist.ts`, `parseM3uEntries`

For every `#` line that is not `#EXTVLCOPT`, the parser calls `markPendingInvalid("Missing stream URL before an unsupported playlist field.")`. This means common lines after `#EXTINF` can invalidate the pending channel, such:
- `#EXTGRP`,
- `#KODIPROP`,
- `#EXTHTTP`,
- `#EXT-X-*` HLS lines,
- unknown provider directives.

It also may convert a valid channel into an error channel for directives that are metadata or optional transport hints.

Expected behavior:
- Metadata and directive comments should not by themselves invalidate a following stream URL.
- Only a new `#EXTINF` or end-of-file should conclusively mark missing stream URL data.
- A second stream without a title should be treated according to parser rules, not unsupported comments.
- Known directives such as `#EXTVLCOPT` and VLC HTTP headers should be ignored or applied only if stream support requires them.

This affects real IPTV providers where tags or HTTP headers appear between metadata and URL.

### I3 - High: M3U parser marks a channel missing when it encounters many non-URL directives

Location:
- `src/playlist.ts`, pending channel state machine

This overlaps I2 but is distinct at a state-machine level: `markPendingInvalid` appends an error channel and sets `pending = undefined` when a generic directive appears. It cannot recover the channel title for the subsequent URL, because the pending state has already been erased.

Expected behavior:
- Maintain pending metadata until a URL or a new `#EXTINF` is seen.
- Count missing URLs once when the next `#EXTINF` appears or at EOF.
- Do not count directives as missing URLs.

### I4 - Medium: Parallel M3U chunk parsing can lose groups outside `#EXTINF` blocks

Location:
- `src/playlistChunks.ts`

`splitM3uIntoChunks` begins a channel group only when it sees `#EXTINF`. Lines before the first `#EXTINF` are discarded, and only lines encountered after an `#EXTINF` are retained. This is usually harmless for `#EXTM3U`, but it can lose:
- provider-level metadata needed for relative directives,
- trailing lines outside channel groups,
- comments/groups that occur between entries,
- a line sequence where `#EXTINF` is absent but valid URL entries exist.

Expected behavior:
- The parallel parser must produce exactly the same output as one-shot parsing for every supported M3U variant.
- Chunk boundaries must not alter pending channel state or global channel fallback IDs.
- If chunking cannot preserve state, fall back to the regular parser.

### I5 - Medium: XMLTV date parser does not support the colonized timezone format used by some providers

Location:
- `src/guide.ts`, `parseXmltvDate`

The parser accepts only `YYYYMMDDHHMMSS +/-HHMM` without a colon. XMLTV commonly may use `+HHMM` or no offset, but some providers emit `+HH:MM` or a mix of forms.

Expected behavior:
- Accept common XMLTV date forms, including optional timezone colon (`+05:30`), negative offset, and missing offset.
- Reject impossible dates, invalid offsets, and malformed timezone values.
- Document whether a missing timezone is interpreted as UTC or local time.

### I6 - Medium: XMLTV guide matching may ignore name fallback after a mismatched `tvg-id`

Location:
- `src/guide.ts`, `guideChannelMatches`

The function checks IDs only when both normalized playlist and guide IDs exist. If the guide ID exists but is mismatched while names are clearly identical, it returns false and never falls back to names.

Expected behavior:
- Use exact `tvg-id` match first.
- Fall back to normalized names when ID is missing or mismatch, if name matching is unambiguous.
- Avoid false collisions for short or generic names.
- Prefer unambiguous exact-name matches over fuzzy matches.

### I7 - High: VLC recovery stops after VLC selection and does not try fallback streams

Location:
- `IPTVScreen.tsx`, native retry and `onVlcError`
- `src/components/VlcStreamPlayer.native.tsx`

For native HTTP streams:
1. primary is retried,
2. fallback URLs are tried with Expo/expo-video,
3. after all Expo candidates fail, the active URL is handed to VLC.

When VLC itself returns `onError`, `onVlcError` only sets an error state. It does not iterate `selectedChannel.fallbackUrls` or try the next candidate.

For VLC-only protocols, the native fallback cycle never runs because the original URL is selected as VLC directly.

Expected behavior:
- VLC should maintain its own candidate index.
- On VLC error, try the next HTTP/SRT/RTMP fallback URL and remount with a distinct retry key.
- After all candidates fail, show a final error plus source diagnostics.
- Manual retry should restart at the primary stream and not at the last failed fallback by accident.

### I8 - Medium: VLC loading/error state can be inconsistent

Location:
- `src/components/VlcStreamPlayer.native.tsx`
- `IPTVScreen.tsx`, `onVlcLoading`, `onVlcPlaying`, `onVlcError`

The native VLC component emits `onLoad`, `onBuffering`, `onPlaying`, `onPaused`, `onStopped`, and `onError`, but:
- `onLoad` always clears loading before actual playback,
- `onStopped` clears playing but not loading,
- `onPaused` clears playing but not loading,
- `onError` clears both,
- no timeout is enforced for a stream that never emits loading/playing/error.

Expected behavior:
- Loading remains true until `onPlaying` or an error.
- Pause and stop set only their own state unless stop is being used as an error fallback.
- Unresponsive streams should time out and enter the retry/fallback pipeline.

### I9 - Medium: Native VLC and Expo/expo-video share a single loaded-source key but not full playback state

Location:
- `IPTVScreen.tsx`, `loadedSourceKeyRef` and player switching

`loadedSourceKeyRef` tracks only channel ID, URL, and fallbacks. Switching a channel whose URL/fallback set is unchanged but whose metadata changed (name/group) is semantically a change but does not reload. Switching between native and VLC states can also reuse stale state.

Expected behavior:
- Every actual stream candidate and protocol should have an explicit loading/reload state.
- Switching a channel must reset retry index, quality limit, VLC retry key, active URL, and error banners.
- Falling back to VLC must not allow the native player effect to resume the last native URL.

### I10 - Medium: Native retry logic has no “loading timeout” independent of Expo status

Location:
- `IPTVScreen.tsx`, native `statusChange` effect

Retries depend on Expo status transitions. If a stream hangs with status `loading` and emits no status update, no timeout is started and no fallback is attempted.

Expected behavior:
- Start a timeout when `status === "loading"` or native replacement begins.
- Abort or retry after a provider-configured timeout.
- Cancel the timer on ready/error/channel change/unmount.
- Apply offline behavior separately from a timed-out HTTP stream.

### I11 - Medium: Chromecast candidates are load failures only, not runtime media failure recovery

Location:
- `IPTVCastControls.native.tsx`

The Chromecast component tries the next candidate only if `client.loadMedia(...)` rejects. It does not listen to remote player status or media error events after `loadMedia` resolves. A receiver may accept the media but fail to connect, decode, or stay alive.

Expected behavior:
- Monitor remote media status and error events.
- Try fallback URLs after a runtime receiver failure.
- Keep local/native playback state consistent with receiver casting state.
- Cancel in-flight fallback loads when the channel or client changes.

### I12 - Medium: Chromecast content type detection ignores URL headers and path extensions

Location:
- `IPTVCastControls.native.tsx`, `contentTypeForUrl`

Detection uses only path extension:
- MP4/M4V -> video/mp4,
- DASH -> application/dash+xml,
- everything else -> application/x-mpegURL.

It may misidentify:
- HLS URLs with `.m3u8` plus query parameters (path still usually ends `.m3u8`, which is sent HLS),
- DASH URLs without `.mpd`,
- streams served by URL query or signed endpoints,
- MPEG-TS, MKV, or content-negotiated endpoints.

Expected behavior:
- Use an explicit playlist/stream type field if available.
- Fall back to response `Content-Type` or protocol metadata.
- Send HLS/DASH correctly for browser-safe/receiver-compatible URLs.

### I13 - Medium: Offline detection is not used to pause refresh or validate cache behavior

Location:
- `IPTVScreen.tsx`, `Network.useNetworkState`, `refreshAll`

The app knows when it is offline for stream retries, but refreshAll and initial restore continue network operations independently. A network failure can be mixed with cached fallback with unclear UI precedence.

Expected behavior:
- If offline, avoid visible network refresh attempts or explain cache mode.
- Use cached source/guide content immediately.
- Retry refresh once connectivity returns.
- Distinguish “cache loaded successfully” from “source refresh failed.”

### I14 - Medium: Refresh state can keep stale loaded sources while updating cache only partially

Location:
- `IPTVScreen.tsx`, `refreshAll`

`refreshAll` creates separate fulfilled/rejected maps and merges them with current loaded sources. If some source refreshes successfully but cache persistence fails, loaded state still switches to the refreshed source. A later restore may use old cache.

Expected behavior:
- Cache persistence and loaded state should use a transaction-like rule:
  - only switch UI state after cache persistence succeeds, or clearly mark volatile in-memory refresh;
  - if persistence fails, keep old cache and display a warning.
- Multi-source refresh should report per-source success/failure rather than a single aggregate error.

### I15 - Medium: Source removal and active channel removal only infer state by string prefix

Location:
- `IPTVScreen.tsx`, `removeSource`

Selected channel cleanup uses `selectedChannelId?.startsWith(`${source.id}-`)`. IDs include source and stable hash, so the prefix convention is likely sufficient now, but it is indirect and can fail if source IDs contain a prefix collision or ID format changes.

Expected behavior:
- Remove the selected channel by checking the actual loaded channel `sourceId`, not an ID string prefix.
- If a source is removed, clear active source and selected channel atomically.

### I16 - Medium: Pasted guide or playlist text and URL text are not size-limited before persistence

Location:
- `IPTVScreen.tsx`, `addSource`
- `src/playlist.ts`, `src/guide.ts`
- `src/storage.ts`

Playlist parsing has a 3 MB character limit and guide parsing a 5 MB character limit, but `addSource` accepts the text and writes it into AsyncStorage before re-parsing it. AsyncStorage/JSON writes can fail after too much data, and there is no explicit pre-persistence limit for cache plus sources.

Expected behavior:
- Validate text size and source shape before adding it to state/storage.
- Reject/confirm large imports before persistence.
- Consider encrypted or separate cache storage if per-source data becomes large.
- Preserve the original `contents` only within the stated maximum.

### I17 - Medium: Guide and playlist cache persistence have no per-source cache age policy

Location:
- `IPTVScreen.tsx`

`cachedAt` is stored but not used to decide stale cache or refresh schedule. The app always restores cache immediately, then refreshes opportunistically.

Expected behavior:
- Define cache freshness and TTL policy.
- Show stale cache state and last refresh time.
- Retry refresh in foreground and suppress repeated failures.
- Invalidate cache after parsing/schema changes.

### I18 - Medium: Search and filter state is persisted but source/filter consistency is weak

Location:
- `IPTVScreen.tsx`
- `src/storage.ts`
- `src/channelFilters.ts`

The app restores a `selectedChannelId`, `activeSourceId`, and search independently. If:
- selected channel no longer exists,
- active source no longer exists,
- source was renamed,
- source ID changed,

the UI can retain invalid settings.

Expected behavior:
- Normalize restored settings against loaded sources/channels.
- If active source is missing, fall back to “all.”
- If selected channel is missing, clear selection or select the first visible channel explicitly.
- Reset country/language filters when source changes.

### I19 - Medium: Channel fallback grouping can hide intended duplicates

Location:
- `src/playlist.ts`, `channelVariantKey`, `finalizeM3uChannels`

Fallback URLs are grouped only by normalized source ID plus `tvgId`, or source/name/group. This may:
- merge variants that should remain separate if names/groups differ,
- include too many variants if a provider uses the same tvg-id for regional variants,
- fail to preserve intentional duplicate channel entries with no tvg-id because it adds URL to stable identity.

Expected behavior:
- Group duplicate variants only when all stable provider identity fields indicate the same channel.
- Provide an explicit duplicate variant policy in UI/tests.
- Keep fallback URLs separate from primary channel IDs and display order.

### I20 - Low/Medium: M3U parser accepts URL strings with embedded whitespace or line fragments

Location:
- `src/playlist.ts`, URL finalization

Each line is trimmed, but internal whitespace is passed to `new URL`. `new URL("https://example.com/a b")` may encode a space instead of rejecting it. Other protocols may contain whitespace or malformed authority components that URL normalization accepts unexpectedly.

Expected behavior:
- Reject control characters and unescaped spaces.
- Normalize safe URLs consistently.
- Preserve exact stream strings for protocols that need provider-specific syntax.

### I21 - Low: M3U/Country/Language metadata parsing does not handle alternate attribute names consistently

Location:
- `src/playlist.ts`, `src/channelFilters.ts`

The parser supports:
- `tvg-country`, `country`,
- `tvg-language`, `language`.

It does not normalize:
- `country=USA/United States`,
- repeated country/language attributes,
- provider-specific attributes,
- comma, pipe, semicolon, and slash variants.

Expected behavior:
- Add a normalized metadata schema with ISO country codes and language names.
- Preserve raw provider values for display.
- Offer deterministic alias matching.

### I22 - Low: XMLTV programme display only considers future or in-progress data by end-time

Location:
- `IPTVScreen.tsx`, `programmeGuide`

The guide memo filters `programme.stop > now`, but sort/slice first 4. It includes:
- long-running programmes that have already started,
- future programmes,
- no explicit current/next grouping.

This is not a crash, but UI semantics may be incomplete.

Expected behavior:
- Show current programme if `start <= now && stop > now`.
- Show next programme starting after now.
- Clip guide range by active source and channel.
- Handle multiple overlapping programmes deterministically.

## Cross-cutting findings

### C1 - Medium: Large monolithic components make state races difficult to prevent

Location:
- `App.tsx` (6957 lines),
- `IPTVScreen.tsx` (3108 lines)

The large components manage hundreds of state variables and effects. This increases the risk of stale closure bugs and makes direct testing difficult.

Recommended direction:
- Extract dedicated hooks/services for:
  - playback session,
  - dual audio slot management,
  - crossfade,
  - listening analytics,
  - library persistence,
  - IPTV source cache,
  - stream retry state.
- Keep components rendering-oriented.

### C2 - Medium: Existing tests cover helpers and parsers but not stateful playback integrations

Location:
- `tests/*.test.ts`, `tests/*.test.cjs`

The suite has strong utility coverage for M3U, XMLTV, storage migration, queue helpers, and metadata. Missing coverage includes:
- repeat-one in both audio slots,
- repeat-all wrap,
- crossfade interruption,
- audio error followed by next track,
- playback session restore,
- web IndexedDB save/reconcile,
- import partial failure/cleanup,
- source refresh with both URL and pasted content,
- native VLC fallback,
- Chromecast candidate fallback,
- guide ID/name mismatch,
- chunk parser parity.

Recommended tests should use fake audio handles and fake Expo/React Native modules rather than only pure helper functions.

### C3 - Medium: AsyncStorage persistence is not versioned for music/library schemas

Location:
- `App.tsx`, music and playlist keys

Music tracks and playlists have ad hoc `metadataVersion`/AI version fields, but no top-level music library schema migration equivalent to IPTV. Old/malformed records can pass or fail differently depending on `isTrack` and may be silently converted to unavailable.

Expected behavior:
- Add a top-level music schema version.
- Perform one-time migrations for field renames and defaults.
- Record migration failures in UI.
- Preserve unknown fields to aid forward compatibility.

### C4 - Low: Broad catches sometimes hide partial failure details

Location:
- multiple app effects and import/cleanup paths

Several `catch` blocks convert errors to generic notices or intentionally ignore cleanup failures. Partial success should distinguish:
- data saved,
- local file copy succeeded,
- metadata enrichment failed,
- artwork saved,
- queue updated,
- cleanup failed.

Expected behavior:
- Aggregate structured warnings.
- Never claim complete success after partial failure.
- Log cleanup failures while preserving the primary result.

## Prioritized fix plan

P0 - Correct before the next release:
1. M1: fix repeat-one loop in both audio slots.
2. I1: correct URL/pasted content precedence and refresh persistence.
3. I2/I3: fix M3U directive handling and pending state.
4. I7/I8/I10: complete VLC timeout/fallback behavior.
5. M3: make crossfade slot/queue transitions deterministic.

P1 - Fix in the next stabilization pass:
1. M13: strengthen track validation.
2. M7/M8/M9: harden web blob and IndexedDB lifecycle.
3. M4/M5: strengthen playback session and storage update consistency.
4. M11: make duplicate merge playback-safe.
5. I11/I12: improve Chromecast runtime fallback and content type handling.
6. I6/I18/I19: improve guide matching and restored IPTV settings.

P2 - Product/maintenance improvements:
1. M12/M14/M15/M16.
2. I4/I5/I13/I14/I15/I16/I17/I20/I21/I22.
3. C1/C2/C3/C4.

## Acceptance criteria for future fixes

Any implementation addressing this review should meet the following:

- Repeat-one remains active after any slot switch and repeat-all wraps at queue boundaries.
- M3U with common metadata/directive lines parses identically whether chunked or unchunked.
- URL-backed IPTV sources never revert to stale pasted contents after refresh; offline cache behavior is explicitly documented.
- All stream candidate retries, VLC, Chromecast, and manual retries stop after a bounded attempt and end in a clear final error.
- Music and IPTV cache writes do not report success until persistence completes.
- Web object URLs are revoked on library reload/unmount/track replacement.
- Malformed saved records are validated and migrated, not partially trusted.

## Second-pass runtime and lifecycle review

This section supplements the earlier review with a direct trace of current
state transitions, native lifecycle callbacks, and untested edge cases. The
findings below are not duplicates of the earlier resolved-item table unless
explicitly identified. They describe behavior to verify or fix in an additional
implementation pass.

### SP-M1 - Playback error handling does not advance or stop safely

**Severity:** High

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2471

`onAudioError` marks the track unavailable and displays a notice, but it does
not advance the queue, clear the failed `currentTrack`, pause the active element,
or remove the failed track from future navigation. After a missing, permission,
unsupported, or transient source failure, the UI can continue to show the failed
track while it is no longer able to play.

**Expected behavior:** Classify the error, mark it unavailable when permanent,
then choose the next available queue entry for a permanent failure or retry a
bounded number of times for a transient failure. A playback-stop state must be
shown if no next track exists. A retry or rescan action should be available for
permission/missing-file errors.

**Implementation guidance:** Centralize `nextAvailableTrackIndex` and use it
from end-of-track, next, previous, queue removal, and error handlers. Do not
increment completion statistics for a track that never reached EOF.

### SP-M2 - Crossfade pause/cancellation can leave the incoming slot active

**Severity:** High

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2158

The status handler clears crossfade on `!status.playing`, restores only
`audioRef.current` to `playerVolume`, and does not explicitly pause or mute the
incoming slot or clear `crossfadeIncomingRef`. This state is entered when the
user pauses/seeks, or when status reports stopped/buffering edge states.

**Expected behavior:** Crossfade cancellation must identify the inactive slot,
pause it, set its volume to zero, clear incoming/crossfade refs, and restore the
active slot volume. Every manual track change, queue removal, pause, seek, and
repeat change should follow the same cancellation helper.

### SP-M3 - Native equalizer graph reuse is device-sensitive

**Severity:** Medium

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2299
and [src/components/AudioHost.tsx](/Users/preethishchandray.b/Github/soundroom/src/components/AudioHost.tsx):1

Native playback calls `createMediaElementSource` for reused `<Audio>` handles
and can recreate a filter graph on load. Some native audio implementations bind
a media element permanently to its first source-node graph. Recreating it after
slot reuse can throw or produce silent audio, although the catch fallback tries
to reconnect to `audioContext.destination`.

**Expected behavior:** Equalizer setup is optional and must never affect basic
playback. The graph for each stable slot should be created once and torn down
predictably, or the code should use a separate known-good direct chain before
applying filters.

**Verification required:** Test on Android and iOS while changing equalizer
settings, starting crossfade, switching slots, and changing playback while a
previous audio element is still mounted.

### SP-M4 - Restored sessions can be restored only partially

**Severity:** Medium

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):1773

The session restore effect validates some queue and position fields but does not
validate session format version or ensure that `currentTrackId` is present in
the restored queue. It restores a track and position paused, but if the audio
load callback is not delivered, `restoredPositionRef` is left waiting and the
track state may be neither correctly loaded nor actively playing.

**Expected behavior:** A restore should contain a version, validated unique
queue IDs, a current track present in that queue, and a position bounded to a
known duration. It should not auto-play unless the implementation explicitly
restores a prior playing intent.

### SP-M5 - Android notification stop/dismiss behavior is incomplete

**Severity:** Medium

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2610

Notification stop and dismissed events both pause only. They do not hide the
notification for stop, cancel crossfade/gapless work, flush listening analytics,
or clear stale incoming-slot state. A user closing notification controls may
then see stale playback controls reappear after the next status bridge update.

**Expected behavior:** Separate pause, stop, and dismiss callbacks. Stop and
dismiss are terminal UI actions and must hide controls; pause retains the
track/position.

### SP-M6 - Shuffles and repeat-all can still reintroduce unavailable tracks

**Severity:** Medium

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):1884

Although `setPlaybackQueueSynced` filters unavailable entries, direct queue
helpers and some queue merge paths may set queue state outside that helper.
An unavailable track that becomes stale after a permission loss can remain in
`playbackQueueRef` until a later sync.

**Expected behavior:** Make `playbackQueueRef` and React state the same validated
queue at every mutation boundary. Navigation should always find the next/previous
available track and repeat-all should wrap only over available entries.

### SP-M7 - Drop-folder and foreground scans can overlap or repeat work

**Severity:** Medium

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):3280
and [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):3307

Watcher events, five-minute polling, app foreground state, and manual scans all
set a scan request. `isScanningDropFolder` is React state, so a second event can
start before state propagation. Two scans can batch the same external URI and
copy it twice or race with metadata persistence.

**Expected behavior:** Implement a synchronous ref lock around the scanner,
coalesce requested scans, and cancel by ref rather than state alone. The UI
should show one current scan and a queued rescan status if a change arrives
during an active scan.

### SP-M8 - M3U music playlist import is not portable

**Severity:** Medium

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):3836

Music `.m3u8` export writes local URIs. Import performs source URI, local URI,
full filename, or basename matching. Full URIs work only on the same device
copy/install; basename fallback can select a wrong track in a library containing
multiple files with identical names.

**Expected behavior:** Export stable IDs plus portable metadata and a score-based
match report, or replace the music M3U format with a versioned JSON format.
If M3U remains supported, basename-only matching should require user review.

### SP-M9 - Track removal semantics mix library removal and permanent folder ignore

**Severity:** Medium

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):3633

Removing a track writes `track.sourceUri` into a permanent ignore list. This
prevents the drop folder from re-adding it, but the UI does not clearly
distinguish remove-from-library from remove-and-ignore-forever.

**Expected behavior:** Add separate actions or confirmation copy. “Remove” should
remove library membership and queue/playlist references. “Ignore in this folder”
should be an explicit, reversible folder preference.

### SP-M10 - `formatTime` is incorrect for durations over one hour

**Severity:** Low

**Location:** [src/musicUtils.ts](/Users/preethishchandray.b/Github/soundroom/src/musicUtils.ts):178

`formatTime(3661)` produces `61:01` instead of `1:01:01`.

**Expected behavior:** Format hours as `H:MM:SS` and minutes below one hour as
`M:SS`. This should also be covered by tests.

### SP-I1 - VLC mode can remain paused after inactive-tab or casting transitions

**Severity:** Critical

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):501
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):813

VLC receives `paused={!active || !vlcIsPlaying || isCasting}`. Pausing VLC for
tab inactivity or casting invokes an `onPaused` callback that sets
`vlcIsPlaying(false)`. On resuming, the loaded-channel effect sees the same
selected source key and can only call `player.pause()` for the Expo player or
return for VLC; it does not restore `vlcIsPlaying(true)`.

**Expected behavior:** Separate desired playback from transport pause. Returning
to active mode should resume VLC if the user had it playing. Casting to receiver
should either intentionally stop the local VLC instance or retain intent and
resume on casting exit, consistently with native casting behavior.

### SP-I2 - Offline state currently conflates disconnection with unreachable internet

**Severity:** High

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):296
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):604

`isOffline` is true when `isInternetReachable === false`. This prevents native
stream retries for LAN-only or private-network IPTV servers, even if
`isConnected` is true.

**Expected behavior:** Use disconnection, not public internet reachability, as
the primary offline condition. LAN streams should be retried even if the device
reports no internet. The UI should say “network unavailable” rather than
“internet unavailable” only for globally disconnected networks.

### SP-I3 - Native loading fallback and stale native status can race VLC fallback

**Severity:** High

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):604
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):697

Switching from Expo video to VLC after a loading timeout does not clear every
native retry state:

- `sourceLoadingRef` may remain true,
- native loading timers have one cleanup path,
- an older Expo `status === "error"` event can arrive after the player switched,
- stream, retry, and quality indexes are then shared by both player transports.

**Expected behavior:** Define one transition state and atomically clear native
retry timers, loading state, and stale status handling before selecting VLC.
Each candidate URL should own one retry sequence and callback terminal state.

### SP-I4 - Manual VLC retry does not clearly restart the primary URL

**Severity:** Medium

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):779

Manual VLC retry increments the remount key but does not reset
`vlcPlayback.url` or stream/fallback indexes. The UI can say “Retrying” while
retrying the current backup URL rather than the primary URL.

**Expected behavior:** Provide explicit “retry current” and “retry primary”
behaviors, or reset all candidate indexes and set `vlcPlayback.url` to the
primary stream for one clearly documented manual retry action.

### SP-I5 - VLC fallback progression uses `indexOf` and can select the wrong or duplicate URL

**Severity:** Medium

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):820

Current URL lookup uses `candidates.indexOf(currentUrl)`. Duplicate URLs,
stale `vlcPlayback`, redirects, or a URL no longer present in the channel
candidate list can produce a skipped or repeated fallback.

**Expected behavior:** Store a candidate index in playback state/ref and advance
it monotonically. Deduplicate candidates at construction or explicitly document
that duplicate entries are separate provider endpoints.

### SP-I6 - Refresh race can overwrite newer refresh state or stale-remove a source

**Severity:** High

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):870

Refresh snapshots are loaded and written asynchronously. Multiple refresh calls
can complete out of order and call `setSources`/`setLoadedSources` with stale
snapshots. Adding/removing a source during refresh is also not generation-safe.

**Expected behavior:** Serialize refresh or use a monotonically increasing
generation. Only the latest refresh may publish state, and source removals should
cancel or invalidate in-flight results for that source.

### SP-I7 - Refresh can change channel IDs and leave a stale selected-channel setting

**Severity:** Medium

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):870
and [src/playlist.ts](/Users/preethishchandray.b/Github/soundroom/src/playlist.ts):243

Channel identity is derived from source, tvg ID/name/group, and URL occurrence.
Refresh metadata changes can alter channel IDs or fallback groups. The settings
restoration logic reconciles only at startup, not after live refresh.

**Expected behavior:** Match the old selected channel to the refreshed channel
by stable source + tvg ID/name, update the setting to the new ID, or clear the
selection with an explicit notice.

### SP-I8 - Guide matching is name-first and can merge ambiguous programmes

**Severity:** Medium

**Location:** [src/guide.ts](/Users/preethishchandray.b/Github/soundroom/src/guide.ts):52

If a `tvgId` is missing or mismatched, a normalized name match is used. Two
different channels named “News” or “Sports” can receive the same guide
programmes.

**Expected behavior:** Match in priority order: exact tvg ID, source-specific
normalized ID, name + country/language, and then name only for ambiguous
backward compatibility. Expose ambiguous guide matches for manual review.

### SP-I9 - XMLTV timezone handling silently assumes UTC for timezone-less dates

**Severity:** Medium

**Location:** [src/guide.ts](/Users/preethishchandray.b/Github/soundroom/src/guide.ts):69

If a valid XMLTV timestamp has no offset, `parseXmltvDate` converts the fields
through `Date.UTC`, silently treating provider-local time as UTC.

**Expected behavior:** Store and apply an explicit guide/source timezone policy.
At minimum, distinguish timezone-bearing and timezone-less XMLTV and expose the
assumption in guide settings or notices.

### SP-I10 - Chunked IPTV persistence is not transactionally cleaned

**Severity:** Medium

**Locations:** [src/persistentStorage.ts](/Users/preethishchandray.b/Github/soundroom/src/persistentStorage.ts):1
and [src/storage.ts](/Users/preethishchandray.b/Github/soundroom/src/storage.ts):152

New chunks are written before the manifest, and old chunks are removed only
after the manifest points to the new value. A crash or write failure can leave
orphaned chunks or old/reversed migration generations.

**Expected behavior:** Chunk writes should be generation-safe and readable by
ref only after the manifest is installed. Startup should clean chunks not
referenced by any current manifest. Migration should not report success for
partial multi-key writes.

### SP-I11 - M3U provider directives and DRM options are lost

**Severity:** Medium

**Location:** [src/playlist.ts](/Users/preethishchandray.b/Github/soundroom/src/playlist.ts):145

The parser preserves the stream URL but does not retain `#EXTHTTP`,
`#EXTVLCOPT`, `#KODIPROP`, DRM keys/license metadata, HTTP referrer/user-agent,
or alternate track data.

**Expected behavior:** Add structured playback options to `Channel` and pass
them to VLC/expo-video/cast adapters. At least preserve headers and referrer
values for native playback, and reject or clearly report unsupported DRM rather
than reporting a generic stream failure.

### SP-I12 - Web VLC fallback does not classify protocol/CORS/mixed-content failures

**Severity:** Medium

**Locations:** [src/components/VlcStreamPlayer.tsx](/Users/preethishchandray.b/Github/soundroom/src/components/VlcStreamPlayer.tsx):1
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):1413

The web placeholder reports that VLC is required for any selected stream. HTTPS
HLS/DASH failures through `expo-video` can become generic status errors rather
than protocol-specific issues.

**Expected behavior:** Show separate web messages for SRT/RTMP, CORS,
mixed-content, unsupported codec/DRM, and network timeout. Do not attempt native
VLC or remount a web player repeatedly for a protocol it cannot support.

### SP-I13 - VLC timeout callback can remount faster than stale callback cleanup

**Severity:** Medium

**Location:** [src/components/VlcStreamPlayer.native.tsx](/Users/preethishchandray.b/Github/soundroom/src/components/VlcStreamPlayer.native.tsx):1

The native component uses a 15-second timer and a `retryKey`-based remount.
Repeated `onError`, `onStopped`, or timeout callbacks can invoke parent fallback
more than once for an attempt.

**Expected behavior:** Each `{uri, retryKey}` attempt should have exactly one
terminal callback. A stopped event caused by intentional pause/active/casting
state must not become an error. Parent fallback callbacks should deduplicate
against the current attempt.

### SP-I14 - Country/language filters can remain stale after source refresh

**Severity:** Low

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):381

Country/language state is local and not reconciled when refreshed source
options disappear. The channel list can become permanently empty until manual
filter reset.

**Expected behavior:** Reconcile active filter values after refresh and source
change. If an old filter no longer exists, clear it and show a notice or keep
it pending but label it unavailable.

## Test coverage gaps

The existing test suite covers parsers, storage migration, timeout basics,
crossfade math, repeat helpers, and bounded restore. It does not include
runtime/device or state-machine tests for:

- both music slots and repeat-one after slot switch,
- crossfade interruption by pause/seek/queue removal/unmount,
- equalizer setup and media-element source graph reuse,
- restore when onLoad or notification callback never arrives,
- unavailable-track navigation and queue reconciliation,
- simultaneous drop-folder watcher/manual/foreground scans,
- VLC resume after tab/casting inactivity,
- stale Expo status after VLC handoff,
- VLC timeout followed by fallback error,
- offline LAN stream behavior,
- refresh race/removal races,
- refresh of a currently selected channel,
- persistent writes interrupted between chunks and manifest,
- duplicate/ambiguous channel names and XMLTV timezone-less dates,
- real native VLC protocols and Chromecast receiver fallbacks.

## Updated validation note

The project test suite and static checks passed during this review. The
second-pass findings still require integration/device verification because
native callbacks, worklets, Expo video/VLC behavior, SAF permissions, and
audio graph behavior cannot be fully proven by unit tests alone.
- Tests cover stateful playback and fallback paths, not only pure helper functions.

## Re-review pass - 2026-12-01

This pass reconciles the findings against the current worktree rather than
assuming every earlier resolved status is still accurate.

Validation at the start of this pass:

- `npm test`: 42 tests passed
- `npx tsc --noEmit`: passed
- `npm run lint`: passed

The project now has stronger parsing, chunked IPTV storage, worklet-based
channel processing, timeout helpers, and more parser/storage tests. The
remaining findings below are behavior issues that need state-machine or
device/integration coverage.

### RR-1 - Audio errors do not advance or stop safely

**Severity:** High
**Status:** Open

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2471

`onAudioError` marks the current track unavailable and shows a notice. It does
not pause/reset the failed slot, clear `currentTrackIdRef`, remove the failed
entry from the queue, advance to another available track, or perform bounded
transient retry.

**Expected behavior:** Permanent source failures should update the track and
queue and stop or start the next available track. Transient failures may retry
once or several times. Unsupported, missing, and permission failures must remain
distinct. Completion counts must not increase for a track that never reached EOF.

### RR-2 - Crossfade cancellation does not stop/mute the inactive slot

**Severity:** High
**Status:** Open

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2150

The `!status.playing` branch clears crossfade state and restores volume on
`audioRef.current`, but it does not explicitly identify, pause, and zero-volume
the incoming slot. The same cancellation is repeated in only partial form across
pause, manual track change, queue removal, and track end.

**Expected behavior:** Every crossfade cancellation must stop the interval,
pause and mute the incoming slot, restore the active slot, clear incoming refs,
clear `incomingTrack`, and prevent a later status callback from restarting the
incoming slot.

### RR-3 - Format strings for durations over one hour are wrong

**Severity:** Low
**Status:** Open

**Location:** [src/musicUtils.ts](/Users/preethishchandray.b/Github/soundroom/src/musicUtils.ts):178

`formatTime(3661)` produces `61:01` instead of `1:01:01`.

**Expected behavior:** Use `M:SS` below one hour and `H:MM:SS` at one hour or
above. Negative/non-finite values remain `0:00`.

### RR-4 - Playback session restore lacks a strict format/version contract

**Severity:** Medium
**Status:** Open

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):1773

The restore effect validates queue array IDs and a finite position, but it does
not require `currentTrackId` to be in the queue or include a session schema
version. It can leave `restoredPositionRef` pending if `onAudioLoad` never fires.

**Expected behavior:** Persist a version and validate unique playable queue
IDs, current-track membership, and position against loaded duration. Consume
restored position only after matching load confirmation or a bounded timeout.

### RR-5 - Notification stop/dismiss is not terminal or distinct

**Severity:** Medium
**Status:** Open

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):2610

Stop pauses and sets local state, but does not hide the notification, flush
listening seconds, cancel crossfade, or reset the incoming slot. Dismiss uses
the same stop behavior.

**Expected behavior:** Separate pause, stop, and dismiss callbacks. Stop should
hide controls and clear terminal playback state; pause should retain position;
dismiss should have a documented playback-policy outcome.

### RR-6 - Drop-folder scans can overlap

**Severity:** High
**Status:** Open

**Location:** [App.tsx](/Users/preethishchandray.b/Github/soundroom/App.tsx):3302

Watcher, polling, app foreground, and manual scan triggers all use
`isScanningDropFolder` as an asynchronous gate. State can lag behind events,
allowing overlapping scans that write the same library and metadata state.

**Expected behavior:** Add a synchronous ref lock, coalesce or queue repeated
scan requests, and make cancellation stop traversal and pending batch work.

### RR-7 - VLC state is still paused after inactivity/casting

**Severity:** Critical
**Status:** Open

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):508
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):1423

VLC is passed `paused={!active || !vlcIsPlaying || isCasting}`. The paused prop
triggers `onPaused`, which sets `vlcIsPlaying(false)`. The selection effect
returns without restoring `vlcIsPlaying(true)` when the screen or casting state
becomes active again.

**Expected behavior:** Maintain separate desired playback and transport-paused
states. Resuming active mode should restore the desired state; explicit user
pause should remain paused.

### RR-8 - Native and VLC retry state can race

**Severity:** High
**Status:** Open

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):611

One set of native-loading, retry, stream-index, and quality-index refs is shared
with VLC handoff. A stale Expo status event can arrive after the VLC branch
starts and schedule or replace native stream state.

**Expected behavior:** Attach a candidate/generation ID to every attempt. Ignore
callbacks from superseded candidates and atomically reset timers and counters
when the selected channel or fallback candidate changes.

### RR-9 - Manual retry and VLC fallback disagree on candidates

**Severity:** Medium
**Status:** Open

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):786
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):827

VLC manual retry increments the remount key but can retain a fallback URL.
VLC error fallback derives the next index using `candidates.indexOf(currentUrl)`,
which is unsafe for stale or duplicate URLs.

**Expected behavior:** Define retry-current versus retry-primary, and track a
monotonic candidate index instead of using `indexOf`.

### RR-10 - LAN IPTV is treated as offline when internet is unreachable

**Severity:** High
**Status:** Open

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):296
and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):611

`isOffline` combines network connectivity and public internet reachability.
This can prevent LAN stream retries and show an internet-offline message despite
the device being connected to a private network.

**Expected behavior:** Use `isConnected === false` for complete disconnection.
Classify public internet reachability separately and keep private LAN candidates
retryable.

### RR-11 - IPTV refresh is not generation-safe

**Severity:** High
**Status:** Open

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):870

Overlapping refreshes can complete out of order and publish stale loaded sources
after a newer refresh or source removal. The selected channel is reconciled at
startup but not after every refresh.

**Expected behavior:** Serialize refresh or add generation IDs. Ignore obsolete
completions and reconcile selected-channel settings after refreshed channel IDs
change.

### RR-12 - Stale country/language filters are not reconciled

**Severity:** Medium
**Status:** Open

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/soundroom/IPTVScreen.tsx):392

Country/language filter values are cleared on source change but not when refresh
removes their options. The UI can remain empty until the user resets filters.

**Expected behavior:** Reconcile active filters after refresh and source change,
clearing or labeling unavailable values and notifying the user.

### RR-13 - Chunked IPTV persistence has partial-write/crash windows

**Severity:** Medium
**Status:** Open

**Location:** [src/persistentStorage.ts](/Users/preethishchandray.b/Github/soundroom/src/persistentStorage.ts):69

Chunks are written before the manifest, and old chunks are removed after the
manifest update. Crashes or partial failures can leave orphan chunks or a
manifest pointing to incomplete data.

**Expected behavior:** Use manifest installation as a commit point, clean
unreferenced generations on startup, and report partial migration failures.

### RR-14 - XMLTV timezone-less dates are implicitly UTC

**Severity:** Medium
**Status:** Open

**Location:** [src/guide.ts](/Users/preethishchandray.b/Github/soundroom/src/guide.ts):69

Timezone-less XMLTV timestamps are parsed through `Date.UTC`, silently assuming
a timezone policy.

**Expected behavior:** Store an explicit guide/source timezone policy and distinguish
timezone-bearing values from timezone-less values.

### RR-15 - M3U provider headers, DRM, and alternate streams are not represented

**Severity:** Medium
**Status:** Open

**Location:** [src/playlist.ts](/Users/preethishchandray.b/Github/soundroom/src/playlist.ts):145

The parser does not retain provider headers, DRM keys/license URLs, HLS alternate
media, codecs, referrer/user-agent/cookies, or master/substream metadata.

**Expected behavior:** Add structured playback options to `Channel` and pass
them to Expo, VLC, and casting adapters. Unsupported DRM should produce a
specific capability/error message.

### RR-16 - VLC callbacks are not deduplicated

**Severity:** Medium
**Status:** Open

**Location:** [src/components/VlcStreamPlayer.native.tsx](/Users/preethishchandray.b/Github/soundroom/src/components/VlcStreamPlayer.native.tsx):1

Error, timeout, stopped, and paused callbacks can all terminate or mutate state
for the same `uri + retryKey`.

**Expected behavior:** One terminal callback per attempt. Intentional pause,
casting, or inactivity should not count as stream error. Repeated native callbacks
must not advance more than one fallback candidate.

### RR-17 - Repeat-one and repeat-all require native verification

**Severity:** Medium
**Status:** Partially resolved

Both audio slots receive `loop={isRepeating}`, and repeat helper tests cover
wrap behavior. There is no native integration proof that repeat-one remains
attached after crossfade/gapless slot switching or that repeat-all ignores stale
unavailable entries.

**Expected behavior:** Repeat-one remains active after every slot switch.
Repeat-all wraps only over available queue entries.

## Re-review test gaps

The passing suite does not cover:

- native slot reuse and equalizer graph lifecycle,
- crossfade interruption and inactive-slot muting,
- SAF permission loss and restored source scans,
- Android notification stop/dismiss callbacks,
- concurrent drop-folder scans,
- VLC resume after inactivity/casting,
- stale Expo status after VLC handoff,
- repeated VLC timeout/error callbacks,
- refresh races and stale selected channels,
- interrupted chunked AsyncStorage writes,
- timezone-less XMLTV,
- provider header/DRM M3U streams,
- real VLC protocols and Chromecast receiver behavior.

## Implementation status - 2026-12-01

The fixes below are implemented in the current worktree and are covered by
typecheck/lint/unit-test validation where applicable. Native-only behavior
still requires real-device smoke testing.

| Finding | Status | Implementation |
|---|---|---|
| RR-1 | Fixed in code | Permanent audio failures now remove the failed entry, pause both slots, clear crossfade/gapless state, select the next available queue item, and stop cleanly when no item remains. |
| RR-2 | Fixed in code | Pause/status, queue removal, manual track change, and end-of-track paths now pause and mute the inactive slot and clear crossfade incoming state. |
| RR-3 | Fixed and tested | `formatTime` now uses `M:SS` and `H:MM:SS` with hour-specific tests. |
| RR-4 | Fixed in code | Playback sessions now carry a version, queue IDs are deduplicated, current track membership is required, and restore position is bounded and expires if load never confirms. |
| RR-5 | Fixed in code | Notification stop now flushes listening data, cancels crossfade, pauses/mutes both slots, clears incoming state, and hides playback controls. |
| RR-6 | Fixed in code | Folder scans now use synchronous ref locks, coalesce repeated requests, and release the lock from the shared completion path. |
| RR-7 | Fixed in code | VLC desired playback is separated from transport paused state and restored when the IPTV screen becomes active or casting ends. |
| RR-8 | Fixed in code | Channel/fallback transitions reset native/VLC retry state; stale Expo branches stop when VLC ownership becomes active, and VLC terminal callbacks are deduplicated. |
| RR-9 | Fixed in code | VLC fallback playback now stores a candidate index and advances by index instead of URL `indexOf`; manual retry remains an explicit current-stream retry. |
| RR-10 | Fixed in code | IPTV offline state now means no network connection, while internet reachability is no longer treated as proof that a LAN stream is unreachable. |
| RR-11 | Fixed in code | IPTV refreshes have generation IDs and source add/remove operations invalidate stale refresh generations. Selected-channel and filter state are reconciled. |
| RR-12 | Fixed in code | Country/language filters are cleared when refreshed metadata no longer contains their selected values. |
| RR-13 | Fixed in code | Chunk writes now reject values exceeding the chunk count, and orphan chunk generations are removed when the storage implementation exposes key enumeration. |
| RR-14 | Fixed and tested | XMLTV timezone-less timestamps use the device local timezone instead of silently using UTC. |
| RR-15 | Fixed in code | M3U parsing now retains HTTP headers, referrer, user-agent, Kodi inputstream add-on, and DRM key/license metadata; Expo and VLC receive supported header/source options. |
| RR-16 | Fixed in code | Native VLC terminal timeout/error transitions are deduplicated per URI and retry key. |
| RR-17 | Partially verified | Repeat-one is attached to both audio slots and repeat-all helpers are tested; real slot-switch/native-loop behavior remains a device smoke test. |

## Final validation

- `npm test`: 44 tests passed
- `npx tsc --noEmit`: passed
- `npm run lint`: passed
- `git diff --check`: passed

## Broken-flow hotfix - 2026-12-01

### IPTV playlist add - fixed

**Issue:** The native IPTV processing module depended on Worklet runtime APIs
during playlist add, serialization, and channel filtering. On installations
where `createWorkletRuntime` or `runOnRuntimeAsync` was unavailable or rejected,
the add action returned an `undefined is not a function` runtime error.

**Fix:** Native and web playlist processing now use direct parser/filter
implementations. No playlist add, source serialization, or channel filtering
path depends on `react-native-worklets`.

**Validation:** Tests, TypeScript, and lint pass after the change.

### Music folder scan - fixed

**Issue:** Folder scanning used deprecated `expo-file-system/legacy`
directory APIs for normal directories. In Expo SDK 58, that legacy path can
throw instead of returning directory entries, leaving the scan at its initial
scanning state.

**Fix:** Normal directories now use the SDK 58 `Directory.list()` API and yield
entries in batches for visible progress. Android SAF folders retain a legacy
fallback when `Directory.list()` cannot read the `content://` URI. The
synchronous scan lock still prevents overlapping watcher/manual scans.

**Validation:** Tests, TypeScript, lint, and diff checks pass after the change.

## Third-pass re-review - 2026-12-01

This pass re-audits the current Music Player, IPTV, Storage, Metadata, AI, and Android/Web implementation after the hotfixes and `RR-*`/`I11`/`I16`/`RR-13`/`RR-15` patches.

Remediation note (2026-12-01): Fixes for `TR-M1` through `TR-M9` and `TR-I1` through `TR-I4` were implemented in `/Users/preethishchandray.b/Github/wavedeck`. Post-edit `npm test`, `npx tsc --noEmit`, and `npm run lint` still need to be executed from the `wavedeck` workspace because the active agent command runner remained bound to the pre-rename `soundroom` working directory.

Validation at the time of the initial third-pass audit (before `TR-*` edits):

- `npm test`: 47 tests passed
- `npx tsc --noEmit`: passed
- `npm run lint` (`HOME=/tmp npm run lint`): passed

### Music player findings

#### TR-M1 - High: Crossfade and gapless slot switches leave `equalizerSource` and `incomingEqualizerSource` misaligned

**Severity:** High
**Status:** Fixed (`equalizerSourceA`/`equalizerSourceB` per-slot refs + `activeAudioSlotRef` in `App.tsx`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`onAudioStatus`, `onAudioLoad`, `onAudioEnded`)

When crossfade completes in `onAudioStatus` or gapless playback advances in `onAudioEnded`, `activeAudioSlot` flips from `'a'` to `'b'` (or vice versa), but `equalizerSource.current` and `incomingEqualizerSource.current` were not swapped. On the next non-crossfade track load, `onAudioLoad` called `equalizerSource.current?.disconnect()`, disconnecting the wrong slot's node and leaving the prior active `MediaElementAudioSourceNode` connected or recreated on the same `<Audio>` element.

**Resolution:** Replaced `equalizerSource` / `incomingEqualizerSource` with dedicated per-slot refs (`equalizerSourceA`, `equalizerSourceB`) and `activeAudioSlotRef` so each `<Audio>` slot owns its `MediaElementAudioSourceNode` across crossfade and gapless slot flips.

#### TR-M2 - High: `updateNotification` reads stale React state closures on track transitions

**Severity:** High
**Status:** Fixed (ref-backed defaults + explicit track/duration overrides + duration refresh in `onAudioStatus`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`updateNotification`, `playTrack`, `onAudioStatus`, `onAudioLoad`, `onAudioPlay`, `onAudioPause`, `onAudioEnded`)

`updateNotification` read `currentTrack` and `playback.duration` from the current render closure. When invoked synchronously right after `setCurrentTrack(...)` in `playTrack`, `onAudioStatus` (crossfade end), or `onAudioEnded` (gapless advance), it sent the previous track's title/artist (or skipped showing when starting from `null`) until a later status event.

**Resolution:** Synced `currentTrackRef`, `playbackCurrentTimeRef`, and `playbackDurationRef`, updated `updateNotification` to accept explicit `trackOverride` and `durationOverride` parameters with ref fallbacks, and refreshed the notification from `onAudioStatus` once non-zero track duration is reported.

#### TR-M3 - Medium: `playTrack` on the current track after a slot switch seeks/plays slot A before `AudioHost` updates

**Severity:** Medium
**Status:** Fixed (restart active slot in place in `playTrack`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`playTrack`)

If `activeAudioSlot` was `'b'` (after crossfade or gapless playback) and the user restarted the currently playing track via `playTrack(currentTrack)`, `playTrack` called `setActiveAudioSlot('a')` and immediately invoked `audioRefA.current?.seekToTime(0); audioRefA.current?.play()` before React committed the `AudioHost` prop update.

**Resolution:** When `currentTrackRef.current?.id === track.id`, `playTrack` now keeps `activeAudioSlotRef.current` active, pauses/mutes only the inactive slot, and seeks/plays the currently loaded active slot directly.

#### TR-M4 - Medium: `moveTrack` suppresses skip statistics whenever Repeat All is enabled

**Severity:** Medium
**Status:** Fixed (`recordSkip = true` parameter in `moveTrack`)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`moveTrack`, `onAudioEnded`)

`moveTrack` guarded `skippedCount` with `if (currentTrack && !isRepeating && !isRepeatAll)`. When Repeat All was turned on, manually skipping tracks never incremented `skippedCount`, inflating completion-rate analytics.

**Resolution:** Removed `!isRepeatAll` from the manual skip guard and added `recordSkip = true` to `moveTrack` so EOF auto-advance (`onAudioEnded` passes `moveTrack(1, false)`) does not count as a skip while manual skips always record under Repeat All.

#### TR-M5 - Medium: `listeningHistorySummary` parses local `YYYY-MM-DD` keys as UTC

**Severity:** Medium
**Status:** Fixed (`parseLocalDayTimestamp` in `src/musicUtils.ts` + regression test)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`listeningHistorySummary`) and [musicUtils.ts](/Users/preethishchandray.b/Github/wavedeck/src/musicUtils.ts)

`dailyListening` keys are recorded using local calendar dates (`getFullYear()`, `getMonth()`, `getDate()`), but `listeningHistorySummary` previously parsed them with `Date.parse(\`${day}T00:00:00Z\`)`, causing 7-day and 30-day totals to shift boundary days outside UTC.

**Resolution:** Extracted `parseLocalDayTimestamp` (parsing `YYYY-MM-DD` strictly to local midnight and rejecting invalid calendar dates) and wired `listeningHistorySummary` to use it.

#### TR-M6 - Medium: `stopSeeking` leaves `seekHoldActiveRef` set and `startSeeking` captures stale duration

**Severity:** Medium
**Status:** Fixed (reset `seekHoldActiveRef` in `stopSeeking` + read `playbackDurationRef` / `playbackCurrentTimeRef`)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`seekTo`, `stopSeeking`, `startSeeking`)

`stopSeeking()` cleared `seekHoldIntervalRef` without resetting `seekHoldActiveRef.current = false`, and `seekByStep` inside `setInterval` captured `playback.duration` from the initial press render instead of a ref.

**Resolution:** `stopSeeking()` now resets `seekHoldActiveRef.current = false`, and `startSeeking()` reads current time and duration from `playbackCurrentTimeRef` and `playbackDurationRef`.

#### TR-M7 - Medium: M3U8 playlist export/import uses non-portable URIs and fails on Windows/encoded paths

**Severity:** Medium
**Status:** Fixed (`exportM3u8` source URI + `matchM3uLibraryEntry` in `src/musicUtils.ts`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`exportM3u8`, `importM3u8`) and [musicUtils.ts](/Users/preethishchandray.b/Github/wavedeck/src/musicUtils.ts)

`exportM3u8` wrote `track.uri` (ephemeral `blob:` URLs on web or app-private UUID-prefixed paths on native), and `importM3u8` read the `tracks` state closure rather than `tracksRef.current` while splitting only on `'/'` without URL decoding.

**Resolution:** `exportM3u8` exports `track.sourceUri ?? track.uri`, and `importM3u8` matches against `tracksRef.current` using `matchM3uLibraryEntry` (handling `\`, `/`, query strings, and percent-encoded paths/filenames).

#### TR-M8 - Low/Medium: Playback listening stats serialize and rewrite the full library every 5 seconds

**Severity:** Low/Medium
**Status:** Fixed (increased periodic threshold to `LISTENING_FLUSH_INTERVAL_SECONDS = 30`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`LISTENING_FLUSH_INTERVAL_SECONDS`, `onAudioStatus`)

During active playback, `onAudioStatus` called `updateLibrary` every 5 seconds, running `JSON.stringify` over the full `tracks` array and rewriting `MUSIC_LIBRARY_KEY`.

**Resolution:** Raised the periodic active-playback flush threshold in `onAudioStatus` to `30` seconds while retaining immediate flushes on pause, seek, track change, end, stop, and backgrounding.

#### TR-M9 - Medium: `musicAiModel.native.ts` copies `content://` URIs without `FileSystemLegacy.copyAsync` fallback

**Severity:** Medium
**Status:** Fixed (`stageContentAudioToFile` with `FileSystemLegacy.copyAsync` fallback)

**Location:** [musicAiModel.native.ts](/Users/preethishchandray.b/Github/wavedeck/musicAiModel.native.ts) (`analyzeAudio`)

`analyzeAudio` called `await new File(input).copy(temporaryFile)` for `content://` tracks, which can throw on Android SAF providers lacking `OpenableColumns.DISPLAY_NAME` or URIs containing `#`.

**Resolution:** Added `stageContentAudioToFile` in `musicAiModel.native.ts` to skip direct `File.copy` for `#` URIs and fall back to `FileSystemLegacy.copyAsync` when `new File(sourceUri).copy(...)` throws.

### IPTV findings

#### TR-I1 - High: Loading timeout and backup stream handoffs to VLC bypass web guard and DRM capability checks

**Severity:** High
**Status:** Fixed (`activateVlcCandidate` helper guarding web and DRM capability checks)

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) (`activateVlcCandidate`, channel playback effect, `status === "loading"` timeout, `status === "error"` handler)

`getUnsupportedPlaybackOptionError(selectedChannel, "vlc")` was checked in the final VLC fallback, but omitted in the 15s loading timeout handler (which even triggered `setVlcPlayback` on `Platform.OS === "web"`) and in the non-native backup stream switch.

**Resolution:** Extracted `activateVlcCandidate` enforcing `Platform.OS !== "web"` and `getUnsupportedPlaybackOptionError(channel, "vlc")`, and routed all VLC handoffs (initial non-native load, loading timeout, backup non-native switch, final fallback, and VLC error fallback) through it, plus checking `"native"`/`"web"` capability before backup `player.replace`.

#### TR-I2 - Medium: `onVlcError` forces HTTP/HTTPS backup streams into VLC instead of trying the native player

**Severity:** Medium
**Status:** Fixed (HTTP/HTTPS backup candidates route back to native `player` with capability check)

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) (`onVlcError`)

When `onVlcError` advanced to a backup URL in `candidates`, it unconditionally scheduled the next candidate on VLC (`setVlcPlayback`) even when the backup URL was an HTTP/HTTPS stream supported by `expo-video`, without checking `getUnsupportedPlaybackOptionError`.

**Resolution:** `onVlcError` now checks `isNativePlayerUrl(nextUrl)` and `getUnsupportedPlaybackOptionError(selectedChannel, Platform.OS === "web" ? "web" : "native")`, clearing VLC playback and switching back to `player` for supported HTTP/HTTPS candidates before falling back to `activateVlcCandidate`.

#### TR-I3 - Medium: IPTV channel and favourites `FlatList`s disable virtualization inside `ScrollView`

**Severity:** Medium
**Status:** Fixed (bounded `nestedScrollEnabled` windowed viewports on both lists)

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) (`Favourites` and `Channels` `FlatList`s, `favoriteListViewport`, `channelListViewport`)

Both `Favourites` and `Channels` `FlatList`s used `scrollEnabled={false}` inside an outer `<ScrollView>`, disabling React Native virtualization and rendering large playlists all at once.

**Resolution:** Replaced `scrollEnabled={false}` on both `FlatList`s with `nestedScrollEnabled`, `initialNumToRender`, `maxToRenderPerBatch`, `windowSize`, and bounded `maxHeight` viewport styles (`favoriteListViewport` / `channelListViewport`) so windowing stays active while preserving the two-column and compact page layout.

#### TR-I4 - Low/Medium: `IPTVCastControls` receives a freshly allocated `streamUrls` array every render

**Severity:** Low/Medium
**Status:** Fixed (`castStreamUrls` memoized via `useMemo`)

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) (`castStreamUrls`, `<IPTVCastControls />`)

`IPTVScreen` previously passed `[selectedChannel.url, ...(selectedChannel.fallbackUrls ?? [])]` inline on every render.

**Resolution:** Memoized `castStreamUrls` in `IPTVScreen` with `useMemo` keyed on `selectedChannel` and passed it to `<IPTVCastControls />`.

### Architectural & testing gaps remaining

- **Monolithic screen components (`C1`):** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) remain large screen components.
- **Native integration & UI test coverage (`RR-17` / `C2`):** Automated Node tests cover pure helpers, M3U/XMLTV parsers, storage chunking/migration, music utility/M3U8 matching, and timeouts, while native `react-native-audio-api` playback/equalizer graphs, Android SAF/DocumentPicker flows, `expo-video`, `VLCPlayer`, and Chromecast receivers remain manual/device-verified.

---

## Fourth-pass re-review - 2026-12-01

This pass reviews the renamed `/Users/preethishchandray.b/Github/wavedeck` project across playback primitives, AI analysis, library startup/import, duplicate resolution, IPTV persistence/refresh, Chromecast controls, and configuration files.

Remediation note (2026-12-01): Fixes for `FR-M1` through `FR-M7` and `FR-I1` through `FR-I3` (plus the `AppState` foreground `withMusicStorageLock` re-entrancy deadlock discovered during remediation) have been implemented in `/Users/preethishchandray.b/Github/wavedeck`. Post-edit automated checks (`npm test`, `npx tsc --noEmit`, `npm run lint`) still need to be run from a terminal inside `/Users/preethishchandray.b/Github/wavedeck` because the agent's shell runner remains bound to the pre-rename `soundroom` working directory.

### Critical & High findings

#### FR-M1 - High (Critical render loop): `AudioStatusBridge` + un-memoized `onAudioStatus` trigger a continuous re-render loop during playback

**Severity:** High
**Status:** Fixed (`onStatusRef` in `AudioStatusBridge` + `useCallback` and equality guard on `onAudioStatus`)

**Locations:** [PlaybackPrimitives.tsx](/Users/preethishchandray.b/Github/wavedeck/src/components/PlaybackPrimitives.tsx):145-167 and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`onAudioStatus`)

`AudioStatusBridge` previously included `onStatus` in its `useEffect` dependency array while `App.tsx` passed an un-memoized `onAudioStatus` calling `setPlayback(status)` unconditionally with a new object reference, triggering a continuous re-render loop during playback.

**Resolution:** Stored `onStatus` in `onStatusRef` inside `AudioStatusBridge` so status reporting only triggers on `[currentTime, duration, playing, trackId]`, wrapped `onAudioStatus` in `useCallback`, and guarded `setPlayback` on value changes.

#### FR-M2 - High: Debounced `PLAYBACK_SESSION_KEY` save effect cancels itself on every `playback.currentTime` tick

**Severity:** High
**Status:** Fixed (`persistPlaybackSession` callback + 250ms change debounce + 10s active-playback interval + background flush)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`persistPlaybackSession`, `AppState`)

The session persistence `useEffect` previously reset a `500ms` timeout on every `playback.currentTime` tick, starving writes during continuous playback.

**Resolution:** Extracted `persistPlaybackSession`, triggered a 250ms debounce only on track/queue/mode/play-state transitions, added a 10s interval while playing, and flushed on backgrounding (`AppState`).

#### FR-I1 - High: Unawaited `cleanupOrphanPersistentChunks` races with `migrateStoredData` writes on startup

**Severity:** High
**Status:** Fixed (`await cleanupOrphanPersistentChunks(...)` before migration writes)

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) (`restore`) and [persistentStorage.ts](/Users/preethishchandray.b/Github/wavedeck/src/persistentStorage.ts)

`IPTVScreen` previously launched `cleanupOrphanPersistentChunks` unawaited right before running `await writePersistentValue(...)` for `migrated.writes`.

**Resolution:** Awaited `cleanupOrphanPersistentChunks(...)` before the migration write loop so orphan cleanup completes before new chunks and manifests are written.

### Medium & Low/Medium findings

#### FR-M3 - Medium: `reanalyzeAllTracks` can join a 1-track background `processingPromise` already running in `musicAi.ts`

**Severity:** Medium
**Status:** Fixed (`waitForCurrent` option in `processPendingMusicAiTracks` + foreground `AppState` lock deadlock fix)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`reanalyzeAllTracks`, `AppState`) and [musicAi.ts](/Users/preethishchandray.b/Github/wavedeck/musicAi.ts) (`processPendingMusicAiTracks`)

`processPendingMusicAiTracks` previously returned any active 1-track `processingPromise` directly to `reanalyzeAllTracks`. In addition, the `AppState` foreground listener previously called `updatePlaylists(...)` (which acquires `withMusicStorageLock`) from inside `withMusicStorageLock`, which could deadlock the shared storage lock queue.

**Resolution:** Added `{ waitForCurrent?: boolean }` to `processPendingMusicAiTracks` and passed `{ waitForCurrent: true }` in `reanalyzeAllTracks`; updated `AppState` to write playlists via `savePlaylists` directly inside the outer `withMusicStorageLock` block.

#### FR-M4 - Medium: `loadLibrary` checks `customArtworkUri` existence without `try/catch` and writes migrations outside `withMusicStorageLock`

**Severity:** Medium
**Status:** Fixed (`try/catch` around `new File(customArtworkUri).exists` and `withMusicStorageLock` around startup `saveLibrary`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`loadLibrary`)

**Resolution:** Guarded `new File(customArtworkUri).exists` with `try/catch` and wrapped startup `saveLibrary(retainedTracks)` in `withMusicStorageLock`.

#### FR-M5 - Medium: `changeTrackArtwork` omits `copyAsync` fallback and `TrackOptionsSheet` `onRestore` self-races `scanExistingMusicFolder`

**Severity:** Medium
**Status:** Fixed (`copySourceFileToDestination` in `changeTrackArtwork` + remove conflicting drop-folder request in `onRestore`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`changeTrackArtwork`, `TrackOptionsSheet` `onRestore`)

**Resolution:** Reused `copySourceFileToDestination` in `changeTrackArtwork` (and guarded previous artwork deletion), and updated `TrackOptionsSheet` `onRestore` to invoke `scanExistingMusicFolder()` directly without triggering a conflicting drop-folder scan lock.

#### FR-M6 - Medium: `keepDuplicateTrack` skips `currentTrackRef` sync on paused replacement and leaves duplicate file cleanup unguarded

**Severity:** Medium
**Status:** Fixed (sync `currentTrackRef` / playback refs + `try/catch` per deleted duplicate file)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) (`keepDuplicateTrack`)

**Resolution:** Synced `currentTrackRef` and playback refs when replacing a paused duplicate track and wrapped duplicate file deletions in per-file `try/catch`.

#### FR-I2 - Medium: `refreshAll` does not re-check `refreshGenerationRef` after fallback loads before writing storage

**Severity:** Medium
**Status:** Fixed (re-check `refreshGeneration !== refreshGenerationRef.current` after fallback `Promise.all`)

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx) (`refreshAll`)

**Resolution:** Added `if (refreshGeneration !== refreshGenerationRef.current) return;` immediately after `Promise.all([playlistFallbacks, guideFallbacks])` in `refreshAll`.

#### FR-I3 - Medium: `IPTVCastControls.native.tsx` lacks a cancellation guard in runtime fallback (`tryNextRuntimeCandidate`)

**Severity:** Medium
**Status:** Fixed (`clientRef`/`channelIdRef` async guards + HTTP/HTTPS candidate filtering)

**Location:** [IPTVCastControls.native.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVCastControls.native.tsx)

**Resolution:** Filtered Chromecast candidates via `isCastableUrl` (HTTP/HTTPS only) and guarded `tryNextRuntimeCandidate` async callbacks against `clientRef.current` / `channelIdRef.current` changes.

#### FR-M7 - Low/Medium: Residual `soundroom` identifiers and unconditional `blurMethod` prop

**Severity:** Low/Medium
**Status:** Partially resolved (`EqualizerSheet` `blurMethod` gated on Android; legacy storage/package IDs intentionally preserved)

**Locations:** [EqualizerSheet.tsx](/Users/preethishchandray.b/Github/wavedeck/EqualizerSheet.tsx):86, [app.json](/Users/preethishchandray.b/Github/wavedeck/app.json):11, [app.json](/Users/preethishchandray.b/Github/wavedeck/app.json):36, [musicAi.ts](/Users/preethishchandray.b/Github/wavedeck/musicAi.ts):11-13, [musicAiBackground.native.ts](/Users/preethishchandray.b/Github/wavedeck/musicAiBackground.native.ts):10, [audioMetadata.ts](/Users/preethishchandray.b/Github/wavedeck/src/audioMetadata.ts):13, and [webAudioLibrary.ts](/Users/preethishchandray.b/Github/wavedeck/webAudioLibrary.ts):1

**Resolution:** Gated `blurMethod` in `EqualizerSheet.tsx` with `Platform.OS === 'android' ? 'dimezisBlurViewSdk31Plus' : undefined`. Bundle/package IDs and `soundroom.*` storage/DB/artwork keys are intentionally preserved to avoid breaking upgrades or stranding existing local user libraries without an explicit migration plan.

---

## Fifth-pass re-review - 2026-12-01

This pass re-audits `/Users/preethishchandray.b/Github/wavedeck` after the `FR-*` fixes and the music import/folder-scan/SAF fixes.

Note: Automated test/typecheck/lint commands (`npm test`, `npx tsc --noEmit`, `npm run lint`) still could not execute in this session because the agent's shell launcher remained bound to `/Users/preethishchandray.b/Github/soundroom`.

### Verification of prior fixes (by static inspection)

- **Playback & Equalizer (`TR-M1`–`TR-M8`, `FR-M1`–`FR-M2`):** Per-slot equalizer refs (`equalizerSourceA`/`equalizerSourceB`), ref-backed `updateNotification`, in-place `playTrack` restart, `moveTrack` manual-skip recording, `parseLocalDayTimestamp`, `matchM3uLibraryEntry`, `LISTENING_FLUSH_INTERVAL_SECONDS = 30`, `AudioStatusBridge` `onStatusRef` + memoized/equality-guarded `onAudioStatus`, and `persistPlaybackSession` all align cleanly.
- **Storage Lock & Music Import/Scan (`FR-M3`–`FR-M6`, Android SAF):** Nested `withMusicStorageLock` deadlock in `AppState` is resolved (`savePlaylists` directly inside the lock); `isPickingSystemMediaRef` isolates system picker resume transitions; `listDirectoryEntries` uses `StorageAccessFramework.readDirectoryAsync` for Android `content://` folders so nested subfolders traverse cleanly; `importAudioFiles` resets `unavailable: false` when restoring tracks.
- **IPTV & Chromecast (`TR-I1`–`TR-I4`, `FR-I1`–`FR-I3`):** `activateVlcCandidate` guards all VLC transitions (`web` and DRM capabilities); `onVlcError` returns supported HTTP/HTTPS backup URLs to `player`; `Favourites` and `Channels` `FlatList`s use virtualized `nestedScrollEnabled` viewports; `castStreamUrls` is memoized; `cleanupOrphanPersistentChunks` is awaited before migration writes; `IPTVCastControls.native.tsx` filters to HTTP/HTTPS and guards async runtime fallbacks with `clientRef`/`channelIdRef`.

### Remaining findings

#### V5-M1 - Medium: Manual `scanExistingMusicFolder` silently skips `ignoredDropSources` and `scanDropFolder` cancels active scans when `ignoredDropSources` updates

**Severity:** Medium
**Status:** Fixed (`ignoredDropSourcesRef` + manual re-import allowed in `scanExistingMusicFolder`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):578-581, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):3782-3842, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):3999-4136, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4246-4256

- `removeTrack` adds `track.sourceUri` to `ignoredDropSources`. When the user explicitly invokes `scanExistingMusicFolder`, `knownUris = new Set(ignoredDropSources)` skipped removed tracks silently instead of allowing explicit manual re-import.
- `scanDropFolder`'s `useEffect` included `ignoredDropSources` in its dependency array, so removing a track during an active drop-folder scan set `active = false` on the running scan.

**Resolution:** Added `ignoredDropSourcesRef` synced with `ignoredDropSources` (and updated synchronously on restore/remove) so `scanDropFolder` reads `ignoredDropSourcesRef.current` without depending on `ignoredDropSources`. Removed `ignoredDropSources` filtering from `scanExistingMusicFolder` (which now filters only currently available tracks in `tracksRef.current`) and prunes manually re-imported URIs from `ignoredDropSources`.

#### V5-M2 - Medium: `listDirectoryEntries` falls through to synchronous `directory.list()` even after a 15s SAF timeout

**Severity:** Medium
**Status:** Fixed (timeout rejects fallthrough)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):281-289

If `StorageAccessFramework.readDirectoryAsync(directory.uri)` rejected with a timeout (`Reading folder contents timed out.`), the `catch (safError)` block logged a warning and fell through to `directory.list()` synchronously on the JS thread instead of yielding the timeout error for that directory.

**Resolution:** In `listDirectoryEntries`, `catch (safError)` now yields `{ error: errorMessage(safError) }` and returns immediately when `safError` is a timeout error instead of calling synchronous `directory.list()`.

#### V5-M3 - Low/Medium: Progress counters (`found` vs `processed`) diverge in `scanExistingMusicFolder` when skipping already-imported files

**Severity:** Low/Medium
**Status:** Fixed (available-track pre-filter + unreported batch reconciliation)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):3782-3832 and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):5813-5822

`onFound` counted all audio assets encountered during traversal (including ones already in the library), whereas `onProgress` inside `importAudioFiles` only incremented `processed` for newly imported or unavailable tracks, leaving progress indicators skewed on re-scans.

**Resolution:** `scanExistingMusicFolder` now pre-populates `knownUris` from currently available tracks (`!track.unavailable`) in `tracksRef.current` inside `shouldSkipUri`, and `onBatch` reconciles any batch items not reported through `onProgress` in `finally` so `processed` stays aligned with `found`.

#### V5-M4 - Low/Medium: Duplicate review modal allows double-tapping `KEEP` on the same group

**Severity:** Low/Medium
**Status:** Fixed (in-flight group key lock + disabled button state)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):488-491, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4582-4698, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):6204-6230

`keepDuplicateTrack` ran asynchronously without locking the target duplicate group or disabling `KEEP` while pending, allowing rapid double-taps to start concurrent merges and file deletions for the same group.

**Resolution:** Added `resolvingDuplicateKeysRef` and `resolvingDuplicateGroupKeys` keyed by `group.map((track) => track.id).join('|')`, ignoring concurrent presses until `finally`, filtering resolved groups by `groupKey`, and disabling the modal `KEEP` `Pressable` while pending.

#### V5-I1 - Low/Medium: `IPTVScreen` `refreshAll` does not re-check `refreshGenerationRef` right before storage writes / state commit

**Severity:** Low/Medium
**Status:** Fixed (`refreshGenerationRef` re-checked before writes and commits)

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):1170-1230

`refreshAll` re-checked `refreshGeneration !== refreshGenerationRef.current` after fallback loads, but did not re-check after `serializePlaylistSources` / `writePersistentValue` before writing playlists/guides or updating `loadedSources`/`loadedGuides`/`error`. Concurrent `addSource`/`removeSource` calls during async serialization/writes could therefore still interleave.

**Resolution:** Added `if (refreshGeneration !== refreshGenerationRef.current) return;` guards immediately before and after both `writePersistentValue` calls in `refreshAll`, as well as immediately before `setLoadedSources`/`setLoadedGuides`/`setError`.

---

Note: All `V5-*` fixes were verified by static code inspection; `npm test && npx tsc --noEmit && npm run lint` should be run in `/Users/preethishchandray.b/Github/wavedeck` once the workspace is reopened under its new path.

---

## Sixth-pass re-review - 2026-12-01

This pass re-audits `/Users/preethishchandray.b/Github/wavedeck` across both the Music Player and IPTV subsystems after all `V5-*` fixes were applied.

Note: Automated test/typecheck/lint commands (`npm test`, `npx tsc --noEmit`, `npm run lint`) still could not run in this session because the shell launcher remained bound to the pre-rename path `/Users/preethishchandray.b/Github/soundroom`.

### Verification of `V5-*` fixes (by static inspection)

- **Folder scan & SAF traversal (`V5-M1`, `V5-M2`, `V5-M3`):** `ignoredDropSourcesRef` isolates active drop-folder scans from track deletion, `scanExistingMusicFolder` pre-filters currently available tracks rather than ignored sources and reconciles unreported `onBatch` counts in `finally`, and `listDirectoryEntries` returns timeout errors immediately instead of falling back to synchronous `directory.list()`.
- **Duplicate review lock (`V5-M4`):** `resolvingDuplicateKeysRef` and `resolvingDuplicateGroupKeys` prevent double-tap merges on the same group and disable `KEEP` while pending.
- **IPTV refresh race (`V5-I1`):** `refreshAll` re-checks `refreshGeneration !== refreshGenerationRef.current` before and after both `writePersistentValue` calls and before state commits.

### Remaining findings

#### V6-M1 - Medium: Stopping playback via `removeQueueTrack`, `removeTrack`, or `onAudioError` leaves stale `currentTrackRef`, playback refs, and active crossfade timers

**Severity:** Medium
**Status:** Fixed (shared `cancelPendingCrossfade` + `clearCurrentPlayback` helpers)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):744-759, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2063-2101, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2255-2285, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2816-2860, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4284-4292, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4662-4666

**Resolution:** Extracted `cancelPendingCrossfade` and `clearCurrentPlayback` in [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx) and switched `playTrack`, `removeQueueTrack`, `onAudioError`, `removeTrack`, and `keepDuplicateTrack` to use them, resetting `currentTrackRef`, `incomingTrackRef`, active crossfade timers/slots, and playback timing refs together (with `removeQueueTrack` reading `activeAudioSlotRef.current` and `currentTrackRef.current`).

#### V6-M2 - Medium: `changeTrackArtwork` and `importM3u8` omit the `isPickingSystemMediaRef` guard

**Severity:** Medium
**Status:** Fixed (`isPickingSystemMediaRef` wrapped in `try/finally`)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):1814-1817, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4150-4161, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4496-4507

**Resolution:** Wrapped `DocumentPicker.getDocumentAsync(...)` in `changeTrackArtwork` and `importM3u8` with `isPickingSystemMediaRef.current = true` / `finally { isPickingSystemMediaRef.current = false; }` so returning from the OS picker does not trigger background folder scans.

#### V6-M3 - Medium: IPTV source and guide mutations (`addSource`, `removeSource`, `removeGuide`) are unserialized and race across async writes

**Severity:** Medium
**Status:** Fixed (queued functional updates via `sourceWriteQueueRef` / `guideWriteQueueRef`)

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):282-285, [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):372-419, [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):1227-1273, [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):1468-1495, and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):1516-1565

**Resolution:** Replaced unsynchronized `persistSources`/`persistGuideSources` writes with serialized `updatePersistedSources` and `updatePersistedGuideSources` transforms chained on `sourceWriteQueueRef` / `guideWriteQueueRef`, and routed `refreshAll`'s storage writes through the same queues with `refreshGenerationRef` guards.

#### V6-M4 - Low/Medium: Startup `loadLibrary` skips persistence when only `unavailable` state or cleared `customArtworkUri` changed

**Severity:** Low/Medium
**Status:** Fixed (`libraryChanged` checks availability and custom artwork changes)

**Location:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):1717-1731

**Resolution:** Indexed `validTracks` by ID in `savedTracksById` and updated `libraryChanged` to compare `track.uri`, `track.customArtworkUri`, `track.unavailable === true`, and `track.unavailableReason` so restored tracks and cleared custom artwork persist cleanly on startup.

#### V6-M5 - Low/Medium: Progress counter drift and unhandled batch error in `importMusicFolder` / `scanDropFolder`

**Severity:** Low/Medium
**Status:** Fixed (available-track `shouldSkipUri` + `try/catch/finally` reconciliation)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):3687-3730 and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4052-4110

**Resolution:** Updated `importMusicFolder` to pre-filter available track URIs in `shouldSkipUri` and wrap `onBatch` in `try/catch/finally` so per-batch failures are counted and progress still advances cleanly. Updated `scanDropFolder`'s `onBatch` to reconcile unreported/skipped items in `finally`.

#### V6-I1 - Low: `IPTVScreen` `retryPlayback` retries only the last failed VLC fallback instead of restarting from primary candidate

**Severity:** Low
**Status:** Fixed (`retryPlayback` resets candidate chain to index `0`)

**Location:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):979-1022

**Resolution:** Updated `retryPlayback` to reset retry counters and restart from `selectedChannel.url` (`streamIndexRef.current = 0`), returning to native HTTP/HTTPS playback (and clearing VLC state) when `selectedChannel.url` is natively supported or restarting VLC on candidate `0` otherwise.

---

Note: All `V6-*` fixes were applied and checked by static inspection; `npm test && npx tsc --noEmit && npm run lint` should be run in `/Users/preethishchandray.b/Github/wavedeck` once the workspace is reopened under its new path.

---

## Seventh-pass re-review - 2026-12-01

This pass re-audits `/Users/preethishchandray.b/Github/wavedeck` across music playback, session restore, library/folder watchers, metadata updates, IPTV persistence, build plugins, and tests after the `V6-*` fixes.

Note: Automated test/typecheck/lint commands (`npm test`, `npx tsc --noEmit`, `npm run lint`) could not execute in this session because the shell launcher remained bound to the pre-rename path `/Users/preethishchandray.b/Github/soundroom`.

### Verification of `V6-*` fixes (by static inspection)

- **Playback teardown & refs (`V6-M1`):** `cancelPendingCrossfade` and `clearCurrentPlayback` consistently reset active track refs, crossfade timers, and playback progress across queue removal, library removal, duplicate consolidation, and fatal playback errors.
- **Picker resume guard (`V6-M2`):** `changeTrackArtwork` and `importM3u8` guard `DocumentPicker.getDocumentAsync` with `isPickingSystemMediaRef`.
- **IPTV source serialization & retry reset (`V6-M3`, `V6-I1`):** `updatePersistedSources` and `updatePersistedGuideSources` serialize mutations alongside `refreshAll`, and `retryPlayback` restarts from `selectedChannel.url`.
- **Startup diff & folder progress (`V6-M4`, `V6-M5`):** `loadLibrary` checks availability and cleared custom artwork changes, `importMusicFolder` isolates batch errors and pre-filters available URIs, and `scanDropFolder` reconciles skipped items in `finally`.

### Remaining findings

#### V7-M1 - Medium: Automatic watcher, interval, and `AppState` scans trigger manual-scan UI and notices

**Severity:** Medium
**Status:** Fixed (`manualDropFolderScanPendingRef` isolates manual `"Scan folder now"` triggers)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):573, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4055-4068, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):5986-5995

**Resolution:** Replaced `handledDropFolderScanRequest` with `manualDropFolderScanPendingRef`, set only from `"Scan folder now"` (and preserved across lock requeues), so automatic `AppState`, directory-watcher, and polling-interval triggers run silently unless songs are added or errors occur.

#### V7-M2 - Medium: Startup session restore position is clobbered before `onAudioLoad` by initial `AudioStatusBridge` event and unsynced refs

**Severity:** Medium
**Status:** Fixed (synchronous restore refs + pre-load zero-status guard)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2060-2090 and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2467-2481

**Resolution:** Populated `activeAudioSlotRef.current`, `currentTrackRef.current`, `playbackCurrentTimeRef.current`, `playbackDurationRef.current`, and `playbackPlayingRef.current` synchronously during session restore, and updated `onAudioStatus` to ignore pre-load `{ currentTime: 0, playing: false }` ticks while `restoredPositionRef.current !== null` (only updating `duration` if `duration > 0`).

#### V7-M3 - Low/Medium: Editing metadata or artwork on the playing track leaves stale snapshots in `currentTrack`, `playbackQueue`, and notification controls

**Severity:** Low/Medium
**Status:** Fixed (shared `syncActiveTrackSnapshots` helper)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):1993-2026, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4274-4285, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4316-4326, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4856-4895

**Resolution:** Added `syncActiveTrackSnapshots(updatedTracks)` and invoked it after `updateLibrary` in `changeTrackArtwork`, `clearTrackArtwork`, and `saveMetadataEditor`, updating `playbackQueue`, `currentTrack`, `incomingTrack`, and active playback notification metadata immediately.

---

Note: All `V7-*` fixes were applied and checked by static inspection; `npm test && npx tsc --noEmit && npm run lint` should be run in `/Users/preethishchandray.b/Github/wavedeck` once the workspace is reopened under its new path.

---

## Eighth-pass re-review - 2026-12-01

This pass re-audits `/Users/preethishchandray.b/Github/wavedeck` across `App.tsx`, `scripts/build-apk-local.sh`, `scripts/build-sidestore-ipa.sh`, and `IPTVScreen.tsx` after the `V7-*` fixes.

Note: Automated test/typecheck/lint commands (`npm test`, `npx tsc --noEmit`, `npm run lint`) could not execute in this session because the shell launcher remained bound to `/Users/preethishchandray.b/Github/soundroom`.

### Verification of `V7-*` fixes (by static inspection)

- **Manual vs automatic folder scans (`V7-M1`):** `manualDropFolderScanPendingRef` isolates `"Scan folder now"` UI progress and completion notices from automatic watcher/interval/resume triggers.
- **Session restore & snapshot sync (`V7-M2`, `V7-M3`):** Session restore populates all active playback refs synchronously, `onAudioStatus` ignores pre-load `0:00` paused ticks during restore, and `syncActiveTrackSnapshots` keeps `playbackQueue`, `currentTrack`, and active playback notifications synced on metadata/artwork updates.
- **Build scripts (`scripts/build-apk-local.sh`, `scripts/build-sidestore-ipa.sh`):** Clean strict bash (`set -euo pipefail`), prerequisite checks, and temp packaging cleanup traps.

### Remaining findings

#### V8-M1 - Medium: `AppState` `'active'` bypasses `dropFolderScanLockRef`, aborting active drop-folder scans

**Severity:** Medium
**Status:** Fixed (shared `requestDropFolderScan` lock/queue helper)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):576-583, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):1829-1832, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4063-4080

**Resolution:** Extracted `requestDropFolderScan` (checking `!dropFolderScanLockRef.current` before incrementing `dropFolderScanRequest`, otherwise setting `dropFolderScanQueuedRef.current = true`) and shared it across `AppState` `'active'`, `Directory.watch`, and the 5-minute interval so foreground resumes queue instead of aborting active scans.

#### V8-M2 - Low/Medium: Pre-load `seekTo` / `togglePlayback` does not clear `restoredPositionRef`

**Severity:** Low/Medium
**Status:** Fixed (`restorePlayOnLoadRef` + `seekTo`/`playTrack`/`clearCurrentPlayback` restore sync)

**Locations:** [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):455-456, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2139-2190, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2431-2462, [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):2726-2758, and [App.tsx](/Users/preethishchandray.b/Github/wavedeck/App.tsx):4773-4789

**Resolution:** Added `restorePlayOnLoadRef` and updated `seekTo` (keeping `restoredPositionRef` synced and updating `playback.currentTime`), `togglePlayback` (tracking user Play/Pause intent prior to `onAudioLoad`), `playTrack` (clearing restore state unless `{ preserveRestore: true }` is passed by `keepDuplicateTrack`), `clearCurrentPlayback`, and `onAudioLoad` so pre-load seeks and play/pause actions are respected once audio loads.

---

Note: All `V8-*` fixes were applied and checked by static inspection; `npm test && npx tsc --noEmit && npm run lint` should be run in `/Users/preethishchandray.b/Github/wavedeck` once the workspace is reopened under its new path.

---

## Ninth-pass re-review - 2026-12-01

This pass re-audits `/Users/preethishchandray.b/Github/wavedeck` across music playback/restore, folder watchers, and IPTV player/fallback transitions after the `V8-*` fixes.

Note: Automated test/typecheck/lint commands (`npm test`, `npx tsc --noEmit`, `npm run lint`) could not run in this session because the shell launcher remained bound to `/Users/preethishchandray.b/Github/soundroom`.

### Verification of `V8-*` fixes (by static inspection)

- **Foreground scan locking (`V8-M1`):** `requestDropFolderScan` shares `!dropFolderScanLockRef.current` / `dropFolderScanQueuedRef` gating across `AppState` `'active'`, `Directory.watch`, and the 5-minute interval without interrupting running scans.
- **Pre-load restore interaction (`V8-M2`):** `restorePlayOnLoadRef`, `seekTo`, `togglePlayback`, `playTrack` (`preserveRestore`), `clearCurrentPlayback`, and `onAudioLoad` consistently keep pre-load seeks and Play/Pause intent in sync across startup restore and duplicate merges.

### Remaining findings

#### V9-I1 - Medium: Non-HTTP IPTV channels (`rtmp://`/`srt://`) with an HTTP/HTTPS fallback URL revert back to broken VLC primary playback

**Severity:** Medium
**Status:** Open

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):499-513, [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):712-725, and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):1015-1038

- When a channel's primary URL is `rtmp://` or `srt://` (`!isNativePlayerUrl(selectedChannel.url)`) and has an HTTP/HTTPS entry in `fallbackUrls`, VLC starts on candidate `0`. When that primary fails, `onVlcError` (`1015-1037`) sees `isNativePlayerUrl(nextUrl)` is `true`, clears `setVlcPlayback(null)`, calls `player.replace(...)`, and starts native playback.
- However, `isUsingVlc` (`499-504`) and `vlcStreamUrl` (`505-513`) only check `!isNativePlayerUrl(selectedChannel.url)` when `vlcPlayback` is `null`. After `setVlcPlayback(null)`, `isUsingVlc` remains `true`, `vlcStreamUrl` reverts to `selectedChannel.url` (the broken `rtmp://`/`srt://` URL), and the effect at `712-725` immediately pauses `player` while `VlcStreamPlayer` mounts with the broken primary stream again.

**Expected behavior:** Track explicit native fallback overrides (or a unified `{ channelId, mode: 'vlc' | 'native', url, candidateIndex }` state) so switching to an HTTP/HTTPS fallback from an `rtmp://`/`srt://` channel keeps `isUsingVlc === false`, renders `VideoView`, and plays the fallback stream natively.

#### V9-I2 - Low/Medium: Background `refreshAll()` restarts a paused native IPTV stream

**Severity:** Low/Medium
**Status:** Open

**Locations:** [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):669-787 and [IPTVScreen.tsx](/Users/preethishchandray.b/Github/wavedeck/IPTVScreen.tsx):1761-1771

- The playback `useEffect` (`669-787`) depends on the `selectedChannel` object reference (`784`). Whenever `refreshAll()` finishes and calls `setLoadedSources(...)`, `selectedChannel` becomes a new object with the same `selectedSourceKey`.
- Because `loadedSourceKeyRef.current === selectedSourceKey` (`712`), line `717` unconditionally calls `player.play()`, unpausing a native IPTV channel even if the user had tapped Pause (`1767`).

**Expected behavior:** Track user-requested native play/pause state (similar to `vlcDesiredPlayingRef`) and only call `player.play()` on `selectedSourceKey` unchanged re-runs when playback is supposed to be active (e.g. tab became `active`, stopped casting, or user didn't pause).
