import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  GUIDES_KEY,
  PLAYLISTS_KEY,
  SETTINGS_KEY,
  STORAGE_SCHEMA_KEY,
  STORAGE_SCHEMA_VERSION,
  migrateStoredData,
} from "../src/storage";

test("storage migration validates entries and preserves valid legacy data", () => {
  const restored = migrateStoredData({
    [PLAYLISTS_KEY]: JSON.stringify([
      { id: "p1", name: "Playlist", url: "https://example.com/list.m3u" },
      { id: 2, name: "Invalid" },
    ]),
    [GUIDES_KEY]: "{broken json",
    [SETTINGS_KEY]: JSON.stringify({ theme: "light", search: "news" }),
    [STORAGE_SCHEMA_KEY]: null,
  });
  assert.equal(restored.sources.length, 1);
  assert.equal(restored.sources[0].id, "p1");
  assert.equal(restored.guides.length, 0);
  assert.equal(restored.settings.theme, "light");
  assert.equal(restored.settings.search, "news");
  assert.equal(restored.writes[STORAGE_SCHEMA_KEY], String(STORAGE_SCHEMA_VERSION));
  assert.equal(restored.writes[GUIDES_KEY], "[]");
});

test("storage defaults invalid settings safely", () => {
  const restored = migrateStoredData({
    [PLAYLISTS_KEY]: "[]",
    [GUIDES_KEY]: "[]",
    [SETTINGS_KEY]: JSON.stringify({ activeSourceId: {}, theme: "blue" }),
    [STORAGE_SCHEMA_KEY]: String(STORAGE_SCHEMA_VERSION),
  });
  assert.equal(restored.settings.activeSourceId, DEFAULT_SETTINGS.activeSourceId);
  assert.equal(restored.settings.theme, DEFAULT_SETTINGS.theme);
});
