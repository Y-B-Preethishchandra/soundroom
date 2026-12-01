const DATABASE_NAME = 'soundroom.web-audio';
const DATABASE_VERSION = 1;
const STORE_NAME = 'tracks';
const WEB_TRACK_PREFIX = 'web-audio:';
const WEB_METADATA_PREFIX = 'web-meta:';

export function describeIndexedDbError(error: unknown): Error {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError') {
      return new Error('Browser storage is full. Free some space or remove local music.');
    }
    if (error.name === 'SecurityError') {
      return new Error('Browser storage is blocked by privacy or private-browsing settings.');
    }
  }
  return error instanceof Error
    ? error
    : new Error('Browser music storage transaction failed.');
}

export async function getWebStorageEstimate(): Promise<{
  usage: number;
  quota: number;
}> {
  if (!navigator.storage?.estimate) return { usage: 0, quota: 0 };
  try {
    const estimate = await navigator.storage.estimate();
    return {
      usage: estimate.usage ?? 0,
      quota: estimate.quota ?? 0,
    };
  } catch {
    return { usage: 0, quota: 0 };
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open browser music storage.'));
    request.onblocked = () => reject(new Error('Browser music storage is blocked by another tab.'));
  });
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, mode);
        const request = operation(transaction.objectStore(STORE_NAME));
        let result: T;
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(request.error ?? new Error('Browser music storage request failed.'));
        transaction.oncomplete = () => {
          database.close();
          resolve(result);
        };
        transaction.onerror = () => {
          database.close();
          reject(transaction.error ?? new Error('Browser music storage transaction failed.'));
        };
        transaction.onabort = () => {
          database.close();
          reject(transaction.error ?? new Error('Browser music storage transaction was aborted.'));
        };
      }),
  );
}

export function webTrackUri(id: string) {
  return `${WEB_TRACK_PREFIX}${id}`;
}

export function webArtworkUri(id: string) {
  return `web-artwork:${id}`;
}

export function webCustomArtworkUri(id: string) {
  return `web-custom-artwork:${id}`;
}

export function isWebTrackUri(uri: string) {
  return uri.startsWith(WEB_TRACK_PREFIX);
}

export async function saveWebAudio(id: string, audio: Blob) {
  try {
    await runTransaction('readwrite', (store) => store.put(audio, id));
    await runTransaction('readwrite', (store) =>
      store.put({ size: audio.size, type: audio.type, kind: 'track' }, `${WEB_METADATA_PREFIX}${id}`),
    );
  } catch (error) {
    throw describeIndexedDbError(error);
  }
}

export async function saveWebArtwork(id: string, artwork: Blob) {
  try {
    await runTransaction('readwrite', (store) => store.put(artwork, webArtworkUri(id)));
    await runTransaction('readwrite', (store) =>
      store.put({ size: artwork.size, type: artwork.type, kind: 'artwork' }, `${WEB_METADATA_PREFIX}artwork:${id}`),
    );
  } catch (error) {
    throw describeIndexedDbError(error);
  }
}

export async function loadWebAudio(id: string): Promise<Blob | undefined> {
  return runTransaction('readonly', (store) => store.get(id));
}

export async function loadWebArtwork(id: string): Promise<Blob | undefined> {
  return runTransaction('readonly', (store) => store.get(webArtworkUri(id)));
}

export async function saveWebCustomArtwork(id: string, artwork: Blob) {
  try {
    await runTransaction('readwrite', (store) => store.put(artwork, webCustomArtworkUri(id)));
    await runTransaction('readwrite', (store) =>
      store.put({ size: artwork.size, type: artwork.type, kind: 'custom-artwork' }, `${WEB_METADATA_PREFIX}custom-artwork:${id}`),
    );
  } catch (error) {
    throw describeIndexedDbError(error);
  }
}

export async function loadWebCustomArtwork(id: string): Promise<Blob | undefined> {
  return runTransaction('readonly', (store) => store.get(webCustomArtworkUri(id)));
}

export async function removeWebCustomArtwork(id: string) {
  await runTransaction('readwrite', (store) => {
    const request = store.delete(webCustomArtworkUri(id));
    store.delete(`${WEB_METADATA_PREFIX}custom-artwork:${id}`);
    return request;
  });
}

export async function removeWebAudio(id: string) {
  await runTransaction('readwrite', (store) => {
    const request = store.delete(id);
    store.delete(webArtworkUri(id));
    store.delete(webCustomArtworkUri(id));
    store.delete(`${WEB_METADATA_PREFIX}${id}`);
    store.delete(`${WEB_METADATA_PREFIX}artwork:${id}`);
    store.delete(`${WEB_METADATA_PREFIX}custom-artwork:${id}`);
    return request;
  });
}

export async function reconcileWebAudioLibrary(trackIds: string[]) {
  await runTransaction('readwrite', (store) => {
    const validKeys = new Set(trackIds);
    const request = store.getAllKeys();
    request.onsuccess = () => {
      for (const key of request.result) {
        if (typeof key !== 'string') continue;
        const isTrackKey = validKeys.has(key);
        const isArtworkKey = key.startsWith('web-artwork:')
          && validKeys.has(key.slice('web-artwork:'.length));
        const isCustomArtworkKey = key.startsWith('web-custom-artwork:')
          && validKeys.has(key.slice('web-custom-artwork:'.length));
        const isMetadataKey = (() => {
          if (!key.startsWith(WEB_METADATA_PREFIX)) return false;
          const suffix = key.slice(WEB_METADATA_PREFIX.length);
          if (suffix.startsWith('artwork:')) {
            return validKeys.has(suffix.slice('artwork:'.length));
          }
          if (suffix.startsWith('custom-artwork:')) {
            return validKeys.has(suffix.slice('custom-artwork:'.length));
          }
          return validKeys.has(suffix);
        })();
        if (!isTrackKey && !isArtworkKey && !isCustomArtworkKey && !isMetadataKey) store.delete(key);
      }
    };
    return request;
  });
}
