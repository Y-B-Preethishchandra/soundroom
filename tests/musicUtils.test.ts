import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatTime,
  getTrackArtworkUri,
  isAudioAsset,
  isPickerCancelled,
  matchM3uLibraryEntry,
  normalizeImportedFileName,
  parseLocalDayTimestamp,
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
