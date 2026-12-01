function filterAvailableTracks(tracks) {
  return tracks.filter((track) => track && track.unavailable !== true);
}

function deduplicateTrackIds(trackIds) {
  return [...new Set(trackIds)];
}

function nextQueueIndex(queue, currentTrackId, direction) {
  const currentIndex = queue.findIndex((track) => track.id === currentTrackId);
  if (currentIndex < 0) return direction > 0 ? 0 : -1;
  return currentIndex + direction;
}

function completionRate(completed, skipped) {
  const outcomes = completed + skipped;
  return outcomes > 0 ? Math.round((completed / outcomes) * 100) : 0;
}

function normalizeRepeatMode(mode) {
  return mode === 'one' || mode === 'all' ? mode : 'off';
}

function crossfadeGains(elapsedMs, durationMs) {
  const safeDuration = Math.max(1, durationMs);
  const ratio = Math.max(0, Math.min(1, elapsedMs / safeDuration));
  return { outgoing: 1 - ratio, incoming: ratio };
}

function repeatAllNextIndex(queueLength, currentIndex) {
  if (queueLength <= 0) return -1;
  if (currentIndex < 0) return 0;
  if (currentIndex + 1 < queueLength) return currentIndex + 1;
  return 0;
}

function boundedRestoredPosition(position, duration) {
  if (!Number.isFinite(position) || position < 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return position;
  return Math.min(position, duration);
}

function validateMetadataNumber(value, label, max) {
  if (!value) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new Error(`${label} must be a whole number from 1 to ${max}.`);
  }
  return parsed;
}

function aggregateDailyListening(tracks) {
  const buckets = new Map();
  for (const track of tracks) {
    for (const [day, seconds] of Object.entries(track.dailyListening ?? {})) {
      buckets.set(day, (buckets.get(day) ?? 0) + seconds);
    }
  }
  return [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function mergeDuplicateStatistics(keeper, duplicates) {
  const all = [keeper, ...duplicates];
  const firstDates = all
    .map((track) => track.firstPlayedAt)
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const lastDates = all
    .map((track) => track.lastPlayedAt)
    .filter((value) => Number.isFinite(value) && value > 0);
  return {
    playCount: all.reduce((total, track) => total + (track.playCount ?? 0), 0),
    listeningSeconds: all.reduce((total, track) => total + (track.listeningSeconds ?? 0), 0),
    completedCount: all.reduce((total, track) => total + (track.completedCount ?? 0), 0),
    skippedCount: all.reduce((total, track) => total + (track.skippedCount ?? 0), 0),
    firstPlayedAt: firstDates[0],
    lastPlayedAt: lastDates.length > 0 ? Math.max(...lastDates) : undefined,
  };
}

module.exports = {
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
};
