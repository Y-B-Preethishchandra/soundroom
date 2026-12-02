import type { GuideSource } from "./guide";
import type { PlaylistSource } from "./playlist";

export const PLAYLISTS_KEY = "@iptv-player/sources";
export const GUIDES_KEY = "@iptv-player/guides";
export const FAVORITES_KEY = "@iptv-player/favorites";
export const SETTINGS_KEY = "@iptv-player/settings";
export const REMINDERS_KEY = "@iptv-player/reminders";
export const STORAGE_SCHEMA_KEY = "@iptv-player/schema-version";
export const STORAGE_SCHEMA_VERSION = 1;
export const MAX_NATIVE_SERIALIZED_IPTV_CHARS = 12_000_000;
export const MAX_WEB_SERIALIZED_IPTV_CHARS = 4_000_000;

export type VideoContentFitMode = "contain" | "cover" | "fill";
export type AutoRefreshIntervalHours = 0 | 6 | 24 | -1;
export type ReminderLeadMinutes = 0 | 5 | 10 | 15;

export type ProgrammeReminder = {
  id: string;
  programmeId: string;
  channelId: string;
  channelName: string;
  title: string;
  start: number;
};

export function hashParentalPin(pin: string): string {
  let hash = 0x811c9dc5;
  const input = `wavedeck-pin:${pin.trim()}`;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function reorderIds(
  ids: readonly string[],
  targetId: string,
  direction: -1 | 1,
): string[] {
  const index = ids.indexOf(targetId);
  if (index < 0) return [...ids];
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= ids.length) return [...ids];
  const reordered = [...ids];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(nextIndex, 0, moved);
  return reordered;
}

export function validateSerializedStorageSize(
  serialized: string,
  label: string,
  maxChars: number,
): void {
  if (serialized.length > maxChars) {
    const limitMb = Math.max(1, Math.round(maxChars / 1_000_000));
    throw new Error(
      `${label} exceed the local storage limit (${limitMb} MB). Remove an older source before adding another.`,
    );
  }
}

export type PlayerSettings = {
  activeSourceId: string;
  selectedChannelId: string | null;
  search: string;
  theme: "light" | "dark";
  hiddenGroups?: string[];
  recentChannelIds?: string[];
  videoContentFit?: VideoContentFitMode;
  autoRefreshIntervalHours?: AutoRefreshIntervalHours;
  lastRefreshedAt?: number;
  reminderLeadMinutes?: ReminderLeadMinutes;
  parentalPinHash?: string;
  lockedGroupKeys?: string[];
  lockedSourceIds?: string[];
};

export const DEFAULT_SETTINGS: PlayerSettings = {
  activeSourceId: "all",
  selectedChannelId: null,
  search: "",
  theme: "dark",
  hiddenGroups: [],
  recentChannelIds: [],
  videoContentFit: "contain",
  autoRefreshIntervalHours: 0,
  reminderLeadMinutes: 0,
  lockedGroupKeys: [],
  lockedSourceIds: [],
};

export type MigratedStorage = {
  sources: PlaylistSource[];
  guides: GuideSource[];
  favoriteChannelIds: string[];
  settings: PlayerSettings;
  writes: Record<string, string>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isOptionalHttpUrl(value: unknown): value is string | undefined {
  if (value === undefined) return true;
  if (typeof value !== "string") return false;
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function isOptionalTimestamp(value: unknown): value is number | undefined {
  return value === undefined ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0);
}

function validSource(value: unknown): value is PlaylistSource {
  if (!isRecord(value) ||
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.name) ||
    !isOptionalHttpUrl(value.url) ||
    !isOptionalString(value.contents) ||
    !isOptionalString(value.cachedContents) ||
    !isOptionalTimestamp(value.cachedAt)) return false;
  // Legacy URL sources may contain both fields; URL/cache precedence is
  // normalized at load time instead of discarding the whole source.
  return true;
}

function validGuide(value: unknown): value is GuideSource {
  return validSource(value);
}

function readArray<T>(
  raw: string | null,
  validate: (value: unknown) => value is T,
): { values: T[]; canonical: string; changed: boolean } {
  let parsed: unknown;
  try {
    parsed = raw === null ? [] : JSON.parse(raw);
  } catch {
    parsed = [];
  }

  const values = Array.isArray(parsed) ? parsed.filter(validate) : [];
  const canonical = JSON.stringify(values);
  return { values, canonical, changed: raw !== canonical };
}

function readStringArray(raw: string | null): {
  values: string[];
  canonical: string;
  changed: boolean;
} {
  let parsed: unknown;
  try {
    parsed = raw === null ? [] : JSON.parse(raw);
  } catch {
    parsed = [];
  }

  const values = Array.isArray(parsed)
    ? [...new Set(parsed.filter(isNonEmptyString))]
    : [];
  const canonical = JSON.stringify(values);
  return { values, canonical, changed: raw !== canonical };
}

function readSettings(raw: string | null): {
  value: PlayerSettings;
  canonical: string;
  changed: boolean;
} {
  let parsed: unknown;
  try {
    parsed = raw === null ? {} : JSON.parse(raw);
  } catch {
    parsed = {};
  }

  const saved = isRecord(parsed) ? parsed : {};
  const optionalStringList = (candidate: unknown): string[] =>
    Array.isArray(candidate)
      ? [...new Set(candidate.filter(isNonEmptyString))]
      : [];
  const videoContentFit: VideoContentFitMode =
    saved.videoContentFit === "contain" ||
    saved.videoContentFit === "cover" ||
    saved.videoContentFit === "fill"
      ? saved.videoContentFit
      : "contain";
  const autoRefreshIntervalHours: AutoRefreshIntervalHours =
    saved.autoRefreshIntervalHours === 0 ||
    saved.autoRefreshIntervalHours === 6 ||
    saved.autoRefreshIntervalHours === 24 ||
    saved.autoRefreshIntervalHours === -1
      ? saved.autoRefreshIntervalHours
      : 0;
  const reminderLeadMinutes: ReminderLeadMinutes =
    saved.reminderLeadMinutes === 0 ||
    saved.reminderLeadMinutes === 5 ||
    saved.reminderLeadMinutes === 10 ||
    saved.reminderLeadMinutes === 15
      ? saved.reminderLeadMinutes
      : 0;
  const value: PlayerSettings = {
    activeSourceId: isNonEmptyString(saved.activeSourceId)
      ? saved.activeSourceId
      : DEFAULT_SETTINGS.activeSourceId,
    selectedChannelId: saved.selectedChannelId === null ||
        typeof saved.selectedChannelId === "string"
      ? saved.selectedChannelId
      : DEFAULT_SETTINGS.selectedChannelId,
    search: typeof saved.search === "string"
      ? saved.search
      : DEFAULT_SETTINGS.search,
    theme: saved.theme === "light" || saved.theme === "dark"
      ? saved.theme
      : DEFAULT_SETTINGS.theme,
    hiddenGroups: optionalStringList(saved.hiddenGroups),
    recentChannelIds: optionalStringList(saved.recentChannelIds).slice(0, 12),
    videoContentFit,
    autoRefreshIntervalHours,
    reminderLeadMinutes,
    ...(typeof saved.lastRefreshedAt === "number" &&
        Number.isFinite(saved.lastRefreshedAt) &&
        saved.lastRefreshedAt >= 0
      ? { lastRefreshedAt: saved.lastRefreshedAt }
      : {}),
    ...(isNonEmptyString(saved.parentalPinHash)
      ? { parentalPinHash: saved.parentalPinHash }
      : {}),
    lockedGroupKeys: optionalStringList(saved.lockedGroupKeys),
    lockedSourceIds: optionalStringList(saved.lockedSourceIds),
  };
  const canonical = JSON.stringify(value);
  return { value, canonical, changed: raw !== canonical };
}

export function isProgrammeReminder(value: unknown): value is ProgrammeReminder {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.programmeId) &&
    isNonEmptyString(value.channelId) &&
    isNonEmptyString(value.channelName) &&
    isNonEmptyString(value.title) &&
    typeof value.start === "number" &&
    Number.isFinite(value.start) &&
    value.start > 0
  );
}

export function parsePlayerSettings(raw: string | null): PlayerSettings {
  return readSettings(raw).value;
}

export function migrateStoredData(
  values: Record<string, string | null>,
): MigratedStorage {
  const playlists = readArray(values[PLAYLISTS_KEY] ?? null, validSource);
  const guides = readArray(values[GUIDES_KEY] ?? null, validGuide);
  const favorites = readStringArray(values[FAVORITES_KEY] ?? null);
  const settings = readSettings(values[SETTINGS_KEY] ?? null);
  const oldVersion = Number(values[STORAGE_SCHEMA_KEY] ?? "");
  const requiresMigration = oldVersion !== STORAGE_SCHEMA_VERSION;
  const writes: Record<string, string> = {};

  if (playlists.changed || requiresMigration) {
    writes[PLAYLISTS_KEY] = playlists.canonical;
  }
  if (guides.changed || requiresMigration) {
    writes[GUIDES_KEY] = guides.canonical;
  }
  if (favorites.changed || requiresMigration) {
    writes[FAVORITES_KEY] = favorites.canonical;
  }
  if (settings.changed || requiresMigration) {
    writes[SETTINGS_KEY] = settings.canonical;
  }
  if (requiresMigration) {
    writes[STORAGE_SCHEMA_KEY] = String(STORAGE_SCHEMA_VERSION);
  }

  return {
    sources: playlists.values,
    guides: guides.values,
    favoriteChannelIds: favorites.values,
    settings: settings.value,
    writes,
  };
}

type RefreshableMediaSource = {
  id: string;
  name: string;
  url?: string;
  contents?: string;
  cachedContents?: string;
  cachedAt?: number;
};

/**
 * Merges asynchronously refreshed source caches onto the latest live source list
 * inside a serialized write transaction without overwriting concurrent additions,
 * deletions, renames, or URL/content edits made while the network fetch ran.
 */
export function mergeRefreshedMediaSources<T extends RefreshableMediaSource>(
  liveSources: readonly T[],
  fetchedSnapshots: readonly T[],
  refreshedSourcesById: ReadonlyMap<string, T>,
): { nextSources: T[]; changed: boolean } {
  const fetchedById = new Map(fetchedSnapshots.map((source) => [source.id, source]));
  let changed = false;
  const nextSources = liveSources.map((liveSource) => {
    const refreshed = refreshedSourcesById.get(liveSource.id);
    const fetchedFrom = fetchedById.get(liveSource.id);
    if (!refreshed || !fetchedFrom) return liveSource;
    if (
      liveSource.url !== fetchedFrom.url ||
      liveSource.contents !== fetchedFrom.contents
    ) {
      return liveSource;
    }
    const merged: T = {
      ...refreshed,
      name: liveSource.name,
    };
    if (
      merged.cachedContents !== liveSource.cachedContents ||
      merged.cachedAt !== liveSource.cachedAt ||
      merged.contents !== liveSource.contents
    ) {
      changed = true;
    }
    return merged;
  });
  return { nextSources, changed };
}
