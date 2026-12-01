type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  multiGet(keys: readonly string[]): Promise<readonly (readonly [string, string | null])[]>;
  multiSet(entries: readonly (readonly [string, string])[]): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
  getAllKeys?: () => Promise<readonly string[]>;
};

const CHUNK_SIZE = 256 * 1024;
const MAX_CHUNKS = 10_000;
const MANIFEST_PREFIX = "@iptv-player/chunked:v1:";

type ChunkManifest = {
  revision: string;
  count: number;
};

function isChunkManifest(value: unknown): value is ChunkManifest {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const manifest = value as Record<string, unknown>;
  return typeof manifest.revision === "string" &&
    /^[a-zA-Z0-9-]+$/.test(manifest.revision) &&
    typeof manifest.count === "number" &&
    Number.isInteger(manifest.count) &&
    manifest.count > 0 &&
    manifest.count <= MAX_CHUNKS;
}

function getManifest(key: string, value: string | null): ChunkManifest | null {
  if (!value?.startsWith(MANIFEST_PREFIX)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(value.slice(MANIFEST_PREFIX.length));
  } catch {
    throw new Error(`Saved data for "${key}" has an invalid chunk manifest.`);
  }
  if (!isChunkManifest(parsed)) {
    throw new Error(`Saved data for "${key}" has an invalid chunk manifest.`);
  }
  return parsed;
}

function chunkKeys(key: string, manifest: ChunkManifest): string[] {
  return Array.from(
    { length: manifest.count },
    (_, index) => `${key}:chunk:${manifest.revision}:${index}`,
  );
}

function splitIntoChunks(value: string): string[] {
  const chunks: string[] = [];
  let offset = 0;
  while (offset < value.length) {
    let end = Math.min(offset + CHUNK_SIZE, value.length);
    if (
      end < value.length &&
      value.charCodeAt(end - 1) >= 0xd800 &&
      value.charCodeAt(end - 1) <= 0xdbff
    ) {
      end -= 1;
    }
    chunks.push(value.slice(offset, end));
    offset = end;
  }
  return chunks;
}

export async function readPersistentValue(
  storage: KeyValueStorage,
  key: string,
): Promise<string | null> {
  const value = await storage.getItem(key);
  const manifest = getManifest(key, value);
  if (!manifest) return value;

  const keys = chunkKeys(key, manifest);
  const storedChunks = new Map(await storage.multiGet(keys));
  const chunks = keys.map((chunkKey) => storedChunks.get(chunkKey));
  return chunks.map((chunk) => {
    if (chunk === null || chunk === undefined) {
      throw new Error(`Saved data for "${key}" is incomplete.`);
    }
    return chunk;
  }).join("");
}

export async function writePersistentValue(
  storage: KeyValueStorage,
  key: string,
  value: string,
): Promise<void> {
  const previous = await storage.getItem(key);
  const oldManifest = getManifest(key, previous);

  if (value.length <= CHUNK_SIZE) {
    await storage.setItem(key, value);
  } else {
    const chunks = splitIntoChunks(value);
    if (chunks.length > MAX_CHUNKS) {
      throw new Error(`Saved data for "${key}" is too large to store.`);
    }
    const revision = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const manifest = { revision, count: chunks.length };
    const keys = chunkKeys(key, manifest);
    await storage.multiSet(chunks.map((chunk, index) => [keys[index], chunk]));
    await storage.setItem(key, `${MANIFEST_PREFIX}${JSON.stringify(manifest)}`);
  }

  if (oldManifest) {
    await storage.multiRemove(chunkKeys(key, oldManifest));
  }

  if (storage.getAllKeys) {
    const allKeys = await storage.getAllKeys();
    const chunkPrefix = `${key}:chunk:`;
    const currentRevision = getManifest(key, await storage.getItem(key));
    const currentKeys = new Set(
      currentRevision ? chunkKeys(key, currentRevision) : [],
    );
    const orphanKeys = allKeys.filter((chunkKey) =>
      chunkKey.startsWith(chunkPrefix) && !currentKeys.has(chunkKey)
    );
    if (orphanKeys.length > 0) await storage.multiRemove(orphanKeys);
  }
}

/**
 * Removes stale chunk keys left behind if an earlier chunked write was
 * interrupted before its cleanup step ran.
 */
export async function cleanupOrphanPersistentChunks(
  storage: KeyValueStorage,
  keys: readonly string[],
): Promise<number> {
  if (!storage.getAllKeys || keys.length === 0) return 0;

  const allKeys = await storage.getAllKeys();
  const activeChunkKeys = new Set<string>();
  const prefixes = keys.map((key) => `${key}:chunk:`);

  for (const key of keys) {
    try {
      const value = await storage.getItem(key);
      const manifest = getManifest(key, value);
      if (!manifest) continue;
      for (const chunkKey of chunkKeys(key, manifest)) {
        activeChunkKeys.add(chunkKey);
      }
    } catch {
      // Leave chunks untouched if the manifest itself cannot be parsed.
    }
  }

  const orphanKeys = allKeys.filter((candidate) =>
    prefixes.some((prefix) => candidate.startsWith(prefix)) &&
    !activeChunkKeys.has(candidate)
  );
  if (orphanKeys.length > 0) {
    await storage.multiRemove(orphanKeys);
  }
  return orphanKeys.length;
}
