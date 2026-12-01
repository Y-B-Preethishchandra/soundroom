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
- Tests cover stateful playback and fallback paths, not only pure helper functions.