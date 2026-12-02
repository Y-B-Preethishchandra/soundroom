import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compareSortValues,
  findActiveLrcIndex,
  formatTime,
  getTrackArtworkUri,
  groupSortValue,
  insertTrackNextInQueue,
  isAudioAsset,
  isPickerCancelled,
  isPlaylist,
  isTrack,
  isTrackBookmark,
  matchM3uLibraryEntry,
  matchM3uLibraryEntryDetailed,
  normalizeAbLoopBounds,
  normalizeImportedFileName,
  parseLocalDayTimestamp,
  parseLrcLyrics,
  parseReplayGainDb,
  replayGainToLinear,
  sanitizeMetadataOverrides,
  trackDetails,
} from '../src/musicUtils';

test('detects audio assets by MIME type or supported filename', () => {
  assert.equal(isAudioAsset({ name: 'song.bin', mimeType: 'audio/mpeg' }), true);
  assert.equal(isAudioAsset({ name: 'song.flac' }), true);
  assert.equal(isAudioAsset({ name: 'cover.jpg', mimeType: 'image/jpeg' }), false);
});

test('normalizes SAF prefixes and extensionless audio names safely', () => {
  assert.equal(normalizeImportedFileName('primary:Artist - Song.mp3'), 'Artist - Song.mp3');
  assert.equal(normalizeImportedFileName('msf:1234', 'audio/mpeg'), 'msf:1234.mp3');
  assert.equal(normalizeImportedFileName('voice-note', 'application/ogg'), 'voice-note.ogg');
  assert.equal(normalizeImportedFileName('Artist: Live.flac', 'audio/flac'), 'Artist: Live.flac');
});

test('formats playback time safely', () => {
  assert.equal(formatTime(-1), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatTime(36000), '10:00:00');
});

test('prefers custom artwork over embedded artwork', () => {
  assert.equal(
    getTrackArtworkUri({
      id: 'track',
      fileName: 'song.mp3',
      title: 'Song',
      artist: 'Artist',
      uri: 'song.mp3',
      artworkUri: 'embedded',
      customArtworkUri: 'custom',
      addedAt: 1,
    }),
    'custom',
  );
});

test('derives title and artist details without losing the filename fallback', () => {
  assert.deepEqual(trackDetails('Artist - Song.mp3'), {
    artist: 'Artist',
    title: 'Song',
  });
  assert.deepEqual(trackDetails('single-track.mp3'), {
    title: 'single-track',
    artist: 'Unknown artist',
  });
});

test('recognizes picker cancellation codes', () => {
  assert.equal(isPickerCancelled({ code: 'ERR_DOCUMENT_PICKER_CANCELED' }), true);
  assert.equal(isPickerCancelled(new Error('network')), false);
});

test('parses local YYYY-MM-DD calendar days without UTC day shift', () => {
  const parsed = parseLocalDayTimestamp('2026-12-01');
  assert.equal(parsed, new Date(2026, 11, 1).getTime());
  assert.equal(parseLocalDayTimestamp('2026-02-30'), null);
  assert.equal(parseLocalDayTimestamp('invalid'), null);
});

test('matches M3U8 entries across Windows separators, percent-encoding, and source URIs', () => {
  const sampleTracks = [
    {
      id: 't1',
      fileName: 'My Favorite Song.flac',
      title: 'My Favorite Song',
      artist: 'Artist',
      uri: 'file:///private/tracks/t1.flac',
      sourceUri: 'content://provider/tree/Music/My%20Favorite%20Song.flac',
      addedAt: 1,
    },
    {
      id: 't2',
      fileName: 'track 02.mp3',
      title: 'Track 02',
      artist: 'Artist',
      uri: 'file:///private/tracks/t2.mp3',
      addedAt: 2,
    },
  ];

  assert.equal(
    matchM3uLibraryEntry('C:\\Music\\Albums\\My%20Favorite%20Song.flac', sampleTracks)?.id,
    't1',
  );
  assert.equal(
    matchM3uLibraryEntry('file:///sdcard/Music/track%2002.mp3?token=1', sampleTracks)?.id,
    't2',
  );
  assert.equal(
    matchM3uLibraryEntry('content://provider/tree/Music/My%20Favorite%20Song.flac', sampleTracks)?.id,
    't1',
  );
  assert.equal(matchM3uLibraryEntry('missing-track.mp3', sampleTracks), undefined);
});

test('parses synced LRC timestamps and finds active line by position', () => {
  const lrc = '[00:10.50]First line\n[00:20][00:35.25]Chorus line\nPlain text';
  const lines = parseLrcLyrics(lrc);
  assert.deepEqual(lines, [
    { time: 10.5, text: 'First line' },
    { time: 20, text: 'Chorus line' },
    { time: 35.25, text: 'Chorus line' },
  ]);
  assert.equal(findActiveLrcIndex(lines, 5), -1);
  assert.equal(findActiveLrcIndex(lines, 12), 0);
  assert.equal(findActiveLrcIndex(lines, 20), 1);
  assert.equal(findActiveLrcIndex(lines, 40), 2);
});

test('parses ReplayGain tags and converts dB safely to linear gain', () => {
  assert.equal(parseReplayGainDb('-6.00 dB'), -6);
  assert.equal(parseReplayGainDb('+3.5 db'), 3.5);
  assert.equal(parseReplayGainDb('not-a-gain'), undefined);
  assert.equal(replayGainToLinear(undefined), 1);
  assert.ok(Math.abs(replayGainToLinear(-6.0206) - 0.5) < 0.01);
  assert.equal(replayGainToLinear(-40), 0.05);
  assert.equal(replayGainToLinear(40), 4);
});

test('detects ambiguous M3U8 basenames and disambiguates using EXTINF titles', () => {
  const duplicateNameTracks = [
    {
      id: 'album1-intro',
      fileName: 'Intro.mp3',
      title: 'Sunrise',
      artist: 'Artist A',
      uri: 'file:///tracks/a1.mp3',
      addedAt: 1,
    },
    {
      id: 'album2-intro',
      fileName: 'Intro.mp3',
      title: 'Midnight',
      artist: 'Artist B',
      uri: 'file:///tracks/a2.mp3',
      addedAt: 2,
    },
  ];

  const ambiguousResult = matchM3uLibraryEntryDetailed('/tmp/Intro.mp3', duplicateNameTracks);
  assert.equal(ambiguousResult.matchType, 'ambiguous');
  assert.equal(ambiguousResult.ambiguous, true);
  assert.equal(ambiguousResult.track, undefined);

  const disambiguated = matchM3uLibraryEntryDetailed(
    '/tmp/Intro.mp3',
    duplicateNameTracks,
    'Artist B - Midnight',
  );
  assert.equal(disambiguated.matchType, 'extinf');
  assert.equal(disambiguated.track?.id, 'album2-intro');
});

test('inserts play-next track right after current track without duplicates', () => {
  const tracks = [
    { id: 'a', fileName: 'a.mp3', title: 'A', artist: 'X', uri: 'a', addedAt: 1 },
    { id: 'b', fileName: 'b.mp3', title: 'B', artist: 'X', uri: 'b', addedAt: 2 },
    { id: 'c', fileName: 'c.mp3', title: 'C', artist: 'X', uri: 'c', addedAt: 3 },
  ];
  const next = insertTrackNextInQueue(tracks, 'a', tracks[2]);
  assert.deepEqual(
    next.map((track) => track.id),
    ['a', 'c', 'b'],
  );
});

test('validates A-B loop bounds and track bookmarks', () => {
  assert.equal(normalizeAbLoopBounds(10, 10.2, 60), null);
  assert.deepEqual(normalizeAbLoopBounds(10, 20, 60), { a: 10, b: 20 });
  assert.deepEqual(normalizeAbLoopBounds(-5, 90, 60), { a: 0, b: 60 });
  assert.equal(
    isTrackBookmark({ id: 'bm1', position: 42.5, label: '0:42', createdAt: 100 }),
    true,
  );
  assert.equal(
    isTrackBookmark({ id: 'bm1', position: -1, label: 'bad', createdAt: 100 }),
    false,
  );
});

test('validates Track records strictly and sanitizes metadataOverrides', () => {
  const validTrack = {
    id: 't1',
    fileName: 'song.mp3',
    title: 'Song',
    artist: 'Artist',
    uri: 'file:///song.mp3',
    addedAt: 100,
    aiTags: [{ category: 'genre' as const, label: 'Rock', score: 0.9 }],
    aiAnalyzedAt: 200,
    aiAnalysisVersion: 3,
    metadataOverrides: { title: 'Custom Title', bpm: 120 },
  };
  assert.equal(isTrack(validTrack), true);
  assert.equal(isTrack({ ...validTrack, addedAt: Number.NaN }), false);
  assert.equal(isTrack({ ...validTrack, aiAnalyzedAt: -5 }), false);
  assert.equal(
    isTrack({ ...validTrack, aiTags: [{ category: 'genre', label: 'Rock', score: Number.POSITIVE_INFINITY }] }),
    false,
  );
  assert.equal(
    isTrack({ ...validTrack, metadataOverrides: { title: 123 } }),
    false,
  );
  assert.equal(
    isTrack({ ...validTrack, metadataOverrides: { unknownField: 'abc' } }),
    false,
  );

  assert.deepEqual(
    sanitizeMetadataOverrides({
      title: '  Renamed  ',
      artist: 42,
      year: '2024',
      bpm: 128,
      trackNumber: 9999,
      unknownKey: 'bad',
    }),
    { title: 'Renamed', year: '2024', bpm: 128 },
  );
});

test('sorts numeric fields numerically with missing values last and avoids group title fallback for metadata fields', () => {
  assert.ok(compareSortValues('2', '10', 'track', 'ascending') < 0);
  assert.ok(compareSortValues('3/12', '10/12', 'track', 'ascending') < 0);
  assert.ok(compareSortValues('', '1', 'bpm', 'ascending') > 0);
  assert.ok(compareSortValues('', '120', 'bpm', 'descending') > 0);

  const groupWithoutBpm = {
    id: 'album-1',
    title: 'Zebra Album',
    subtitle: 'Artist',
    count: 1,
    tracks: [
      {
        id: 't1',
        fileName: 'a.mp3',
        title: 'A',
        artist: 'Artist',
        uri: 'a.mp3',
        addedAt: 1,
      },
    ],
    newestAddedAt: 1,
    oldestAddedAt: 1,
    metadata: {},
  };
  assert.equal(groupSortValue(groupWithoutBpm, 'bpm', 'albums'), '');
  assert.equal(groupSortValue(groupWithoutBpm, 'year', 'albums'), '');
  assert.equal(groupSortValue(groupWithoutBpm, 'name', 'albums'), 'Zebra Album');
});

test('validates Playlist records strictly', () => {
  const validPlaylist = {
    id: 'pl-1',
    name: 'Roadtrip',
    trackIds: ['t1', 't2'],
    createdAt: 100,
    updatedAt: 200,
  };
  assert.equal(isPlaylist(validPlaylist), true);
  assert.equal(isPlaylist({ ...validPlaylist, id: '   ' }), false);
  assert.equal(isPlaylist({ ...validPlaylist, name: '' }), false);
  assert.equal(isPlaylist({ ...validPlaylist, createdAt: Number.NaN }), false);
  assert.equal(isPlaylist({ ...validPlaylist, updatedAt: -1 }), false);
  assert.equal(isPlaylist({ ...validPlaylist, trackIds: ['t1', 123] }), false);
});
