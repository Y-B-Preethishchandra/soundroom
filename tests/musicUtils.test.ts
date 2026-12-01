import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatTime,
  getTrackArtworkUri,
  isAudioAsset,
  isPickerCancelled,
  trackDetails,
} from '../src/musicUtils';

test('detects audio assets by MIME type or supported filename', () => {
  assert.equal(isAudioAsset({ name: 'song.bin', mimeType: 'audio/mpeg' }), true);
  assert.equal(isAudioAsset({ name: 'song.flac' }), true);
  assert.equal(isAudioAsset({ name: 'cover.jpg', mimeType: 'image/jpeg' }), false);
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
