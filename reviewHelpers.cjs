function filterAvailableTracks(tracks) {
  return tracks.filter((track) => track && track.unavailable !== true);
}

function deduplicateTrackIds(trackIds) {
  return [...new Set(trackIds)];
}

function nextQueueIndex(queue, currentTrackId, direction) {
  const currentIndex = queue.findIndex((track) => track.id === currentTrackId);
  if (currentIndex < 0) return direction > 0 ? 0 : -1;
  if (queue.length <= 0) return -1;
  if (direction > 0) return (currentIndex + 1) % queue.length;
  if (direction < 0) return (currentIndex - 1 + queue.length) % queue.length;
  return currentIndex;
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

function repeatAllPreviousIndex(queueLength, currentIndex) {
  if (queueLength <= 0) return -1;
  if (currentIndex < 0) return 0;
  return (currentIndex - 1 + queueLength) % queueLength;
}

function classifyAudioError(error) {
  if (typeof error !== 'object' || error === null) return 'unknown';
  const message = `${error.message ?? ''} ${error.name ?? ''}`.toLocaleLowerCase();
  if (/permission|denied|secure|authorization|eacces|unauthorized/.test(message)) {
    return 'permission';
  }
  if (/missing|not found|enoent|does not exist|no such file|unavailable|revoked/.test(message)) {
    return 'missing';
  }
  if (/network|timeout|timed out|offline|connection|econn|http/.test(message)) {
    return 'network';
  }
  if (/unsupported|codec|format|decode|not supported|invalid/.test(message)) {
    return 'unsupported';
  }
  return 'unknown';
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
  const dailyListening = {};
  for (const track of all) {
    for (const [day, seconds] of Object.entries(track.dailyListening ?? {})) {
      if (!Number.isFinite(seconds) || seconds < 0) continue;
      dailyListening[day] = (dailyListening[day] ?? 0) + seconds;
    }
  }
  return {
    playCount: all.reduce((total, track) => total + (track.playCount ?? 0), 0),
    listeningSeconds: all.reduce((total, track) => total + (track.listeningSeconds ?? 0), 0),
    completedCount: all.reduce((total, track) => total + (track.completedCount ?? 0), 0),
    skippedCount: all.reduce((total, track) => total + (track.skippedCount ?? 0), 0),
    firstPlayedAt: firstDates[0],
    lastPlayedAt: lastDates.length > 0 ? Math.max(...lastDates) : undefined,
    dailyListening,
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
  repeatAllPreviousIndex,
  classifyAudioError,
  validateMetadataNumber,
  aggregateDailyListening,
  mergeDuplicateStatistics,
};
