import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  FAVORITES_KEY,
  GUIDES_KEY,
  PLAYLISTS_KEY,
  SETTINGS_KEY,
  STORAGE_SCHEMA_KEY,
  STORAGE_SCHEMA_VERSION,
  migrateStoredData,
  validateSerializedStorageSize,
} from "../src/storage";
import {
  cleanupOrphanPersistentChunks,
  readPersistentValue,
  writePersistentValue,
} from "../src/persistentStorage";

class MemoryStorage {
  readonly values = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async multiGet(keys: readonly string[]): Promise<[string, string | null][]> {
    return keys.map((key) => [key, this.values.get(key) ?? null]);
  }

  async multiSet(entries: readonly (readonly [string, string])[]): Promise<void> {
    for (const [key, value] of entries) this.values.set(key, value);
  }

  async multiRemove(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.values.delete(key);
  }

  async getAllKeys(): Promise<readonly string[]> {
    return [...this.values.keys()];
  }
}

test("storage migration validates entries and preserves valid legacy data", () => {
  const restored = migrateStoredData({
    [PLAYLISTS_KEY]: JSON.stringify([
      { id: "p1", name: "Playlist", url: "https://example.com/list.m3u" },
      { id: 2, name: "Invalid" },
    ]),
    [GUIDES_KEY]: "{broken json",
    [FAVORITES_KEY]: JSON.stringify(["channel-1", 2, "", "channel-1"]),
    [SETTINGS_KEY]: JSON.stringify({ theme: "light", search: "news" }),
    [STORAGE_SCHEMA_KEY]: null,
  });
  assert.equal(restored.sources.length, 1);
  assert.equal(restored.sources[0].id, "p1");
  assert.equal(restored.guides.length, 0);
  assert.deepEqual(restored.favoriteChannelIds, ["channel-1"]);
  assert.equal(restored.writes[FAVORITES_KEY], '["channel-1"]');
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

test("large IPTV source data is chunked and restored without changing its value", async () => {
  const storage = new MemoryStorage();
  const value = JSON.stringify([
    { id: "p1", name: "Playlist", cachedContents: "é🎵".repeat(200_000) },
  ]);

  await writePersistentValue(storage, PLAYLISTS_KEY, value);

  const manifest = await storage.getItem(PLAYLISTS_KEY);
  assert.match(manifest ?? "", /^@iptv-player\/chunked:v1:/);
  for (const [key, chunk] of storage.values) {
    if (key.startsWith(`${PLAYLISTS_KEY}:chunk:`)) {
      assert.ok(chunk.length <= 256 * 1024);
    }
  }
  assert.equal(await readPersistentValue(storage, PLAYLISTS_KEY), value);
});

test("rewriting legacy or chunked IPTV data removes obsolete chunks", async () => {
  const storage = new MemoryStorage();
  storage.values.set(PLAYLISTS_KEY, "[]");

  await writePersistentValue(storage, PLAYLISTS_KEY, "x".repeat(300_000));
  const chunkKeys = [...storage.values.keys()].filter((key) =>
    key.startsWith(`${PLAYLISTS_KEY}:chunk:`)
  );
  assert.ok(chunkKeys.length > 0);

  await writePersistentValue(storage, PLAYLISTS_KEY, "[]");

  assert.equal(await readPersistentValue(storage, PLAYLISTS_KEY), "[]");
  assert.equal(
    [...storage.values.keys()].some((key) =>
      key.startsWith(`${PLAYLISTS_KEY}:chunk:`)
    ),
    false,
  );
});

test("legacy IPTV values remain readable and incomplete chunk data fails clearly", async () => {
  const storage = new MemoryStorage();
  storage.values.set(PLAYLISTS_KEY, "[]");
  assert.equal(await readPersistentValue(storage, PLAYLISTS_KEY), "[]");

  await writePersistentValue(storage, PLAYLISTS_KEY, "x".repeat(300_000));
  const missingChunk = [...storage.values.keys()].find((key) =>
    key.startsWith(`${PLAYLISTS_KEY}:chunk:`)
  );
  assert.ok(missingChunk);
  storage.values.delete(missingChunk);
  await assert.rejects(
    readPersistentValue(storage, PLAYLISTS_KEY),
    /Saved data .* is incomplete/,
  );
});

test("startup orphan chunk cleanup removes unreferenced chunks and enforces size limits", async () => {
  const storage = new MemoryStorage();
  await writePersistentValue(storage, PLAYLISTS_KEY, "x".repeat(300_000));
  storage.values.set(`${PLAYLISTS_KEY}:chunk:stale-rev:0`, "orphan-data");

  const removed = await cleanupOrphanPersistentChunks(storage, [PLAYLISTS_KEY]);
  assert.equal(removed, 1);
  assert.equal(storage.values.has(`${PLAYLISTS_KEY}:chunk:stale-rev:0`), false);
  assert.equal(await readPersistentValue(storage, PLAYLISTS_KEY), "x".repeat(300_000));

  assert.throws(
    () => validateSerializedStorageSize("x".repeat(101), "Saved playlists", 100),
    /exceed the local storage limit/,
  );
});
