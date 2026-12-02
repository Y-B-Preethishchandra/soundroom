const test = require('node:test');
const assert = require('node:assert/strict');

const {
  filterAvailableTracks,
  deduplicateTrackIds,
  nextQueueIndex,
  completionRate,
  normalizeRepeatMode,
  crossfadeGains,
  repeatAllNextIndex,
  boundedRestoredPosition,
  validateMetadataNumber,
  aggregateDailyListening,
  mergeDuplicateStatistics,
  classifyAudioError,
  repeatAllPreviousIndex,
} = require('../reviewHelpers.cjs');

test('filters unavailable tracks from playback surfaces', () => {
  const queue = [
    { id: 'a', unavailable: false },
    { id: 'b', unavailable: true },
    { id: 'c' },
  ];
  assert.deepEqual(filterAvailableTracks(queue).map((track) => track.id), ['a', 'c']);
});

test('deduplicates playlist and queue track IDs', () => {
  assert.deepEqual(deduplicateTrackIds(['a', 'b', 'a', 'c']), ['a', 'b', 'c']);
});

test('computes next and previous queue indexes', () => {
  const queue = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(nextQueueIndex(queue, 'a', 1), 1);
  assert.equal(nextQueueIndex(queue, 'c', -1), 1);
  assert.equal(nextQueueIndex(queue, 'missing', 1), 0);
});

test('calculates completion rate safely', () => {
  assert.equal(completionRate(3, 1), 75);
  assert.equal(completionRate(0, 0), 0);
});

test('normalizes repeat modes', () => {
  assert.equal(normalizeRepeatMode('one'), 'one');
  assert.equal(normalizeRepeatMode('all'), 'all');
  assert.equal(normalizeRepeatMode('bad'), 'off');
});

test('crossfade ramps produce complementary gains', () => {
  assert.deepEqual(crossfadeGains(0, 3000), { outgoing: 1, incoming: 0 });
  assert.deepEqual(crossfadeGains(1500, 3000), { outgoing: 0.5, incoming: 0.5 });
  assert.deepEqual(crossfadeGains(3000, 3000), { outgoing: 0, incoming: 1 });
});

test('repeat-all wraps to the first queue track', () => {
  assert.equal(repeatAllNextIndex(3, 1), 2);
  assert.equal(repeatAllNextIndex(3, 2), 0);
  assert.equal(repeatAllNextIndex(0, 0), -1);
});

test('restored playback position stays bounded', () => {
  assert.equal(boundedRestoredPosition(-5, 200), 0);
  assert.equal(boundedRestoredPosition(250, 200), 200);
  assert.equal(boundedRestoredPosition(42, 0), 42);
});

test('metadata numeric validation rejects invalid values', () => {
  assert.equal(validateMetadataNumber('128', 'BPM', 300), 128);
  assert.equal(validateMetadataNumber('', 'BPM', 300), undefined);
  assert.throws(() => validateMetadataNumber('301', 'BPM', 300));
  assert.throws(() => validateMetadataNumber('1.5', 'Track number', 999));
});

test('daily listening aggregates persisted per-day totals', () => {
  const tracks = [
    { dailyListening: { '2026-12-01': 30, '2026-11-30': 10 } },
    { dailyListening: { '2026-12-01': 20 } },
  ];
  assert.deepEqual(aggregateDailyListening(tracks), [
    ['2026-11-30', 10],
    ['2026-12-01', 50],
  ]);
});

test('duplicate merge statistics include all listening fields', () => {
  const merged = mergeDuplicateStatistics(
    { playCount: 2, listeningSeconds: 20, completedCount: 1, skippedCount: 0, firstPlayedAt: 100, lastPlayedAt: 200, dailyListening: { '2026-12-01': 10 } },
    [
      { playCount: 3, listeningSeconds: 30, completedCount: 2, skippedCount: 1, firstPlayedAt: 50, lastPlayedAt: 300, dailyListening: { '2026-12-01': 15 } },
    ],
  );
  assert.equal(merged.playCount, 5);
  assert.equal(merged.listeningSeconds, 50);
  assert.equal(merged.firstPlayedAt, 50);
  assert.equal(merged.lastPlayedAt, 300);
  assert.deepEqual(merged.dailyListening, { '2026-12-01': 25 });
});

test('repeat-all previous navigation wraps to the final track', () => {
  assert.equal(repeatAllPreviousIndex(3, 0), 2);
  assert.equal(repeatAllPreviousIndex(3, 2), 1);
  assert.equal(repeatAllPreviousIndex(0, 0), -1);
});

test('audio errors are classified by missing, permission, network, unsupported, or unknown cause', () => {
  assert.equal(classifyAudioError({ name: 'NotFoundError', message: 'No such file' }), 'missing');
  assert.equal(classifyAudioError({ name: 'SecurityError', message: 'Permission denied' }), 'permission');
  assert.equal(classifyAudioError({ message: 'Audio codec is not supported' }), 'unsupported');
  assert.equal(classifyAudioError({ message: 'Request timed out over network' }), 'network');
  assert.equal(classifyAudioError({ message: 'Something unexpected happened' }), 'unknown');
  assert.equal(classifyAudioError(null), 'unknown');
});
