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
        const operationOnSuccess = request.onsuccess;
        request.onsuccess = (event) => {
          operationOnSuccess?.call(request, event);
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

function runWriteTransaction(operation: (store: IDBObjectStore) => void): Promise<void> {
  return openDatabase().then(
    (database) =>
      new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        try {
          operation(store);
        } catch (error) {
          transaction.abort();
          reject(error);
          database.close();
          return;
        }
        transaction.oncomplete = () => {
          database.close();
          resolve();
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
    await runWriteTransaction((store) => {
      store.put(audio, id);
      store.put({ size: audio.size, type: audio.type, kind: 'track' }, `${WEB_METADATA_PREFIX}${id}`);
    });
  } catch (error) {
    throw describeIndexedDbError(error);
  }
}

export async function saveWebArtwork(id: string, artwork: Blob) {
  try {
    await runWriteTransaction((store) => {
      store.put(artwork, webArtworkUri(id));
      store.put({ size: artwork.size, type: artwork.type, kind: 'artwork' }, `${WEB_METADATA_PREFIX}artwork:${id}`);
    });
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
    await runWriteTransaction((store) => {
      store.put(artwork, webCustomArtworkUri(id));
      store.put({ size: artwork.size, type: artwork.type, kind: 'custom-artwork' }, `${WEB_METADATA_PREFIX}custom-artwork:${id}`);
    });
  } catch (error) {
    throw describeIndexedDbError(error);
  }
}

export async function loadWebCustomArtwork(id: string): Promise<Blob | undefined> {
  return runTransaction('readonly', (store) => store.get(webCustomArtworkUri(id)));
}

export async function removeWebCustomArtwork(id: string) {
  await runWriteTransaction((store) => {
    store.delete(webCustomArtworkUri(id));
    store.delete(`${WEB_METADATA_PREFIX}custom-artwork:${id}`);
  });
}

export async function removeWebAudio(id: string) {
  await runWriteTransaction((store) => {
    store.delete(id);
    store.delete(webArtworkUri(id));
    store.delete(webCustomArtworkUri(id));
    store.delete(`${WEB_METADATA_PREFIX}${id}`);
    store.delete(`${WEB_METADATA_PREFIX}artwork:${id}`);
    store.delete(`${WEB_METADATA_PREFIX}custom-artwork:${id}`);
  });
}

export async function reconcileWebAudioLibrary(trackIds: string[]) {
  try {
    await runTransaction('readwrite', (store) => {
      const validKeys = new Set(trackIds);
      const request = store.getAllKeys();
      request.onsuccess = () => {
        const keySet = new Set(
          request.result.filter((key): key is string => typeof key === 'string'),
        );
        const retainedTrackIds = new Set(
          [...validKeys].filter((id) => keySet.has(id) && keySet.has(`${WEB_METADATA_PREFIX}${id}`)),
        );
        for (const key of request.result) {
          if (typeof key !== 'string') continue;
          const isTrackKey = retainedTrackIds.has(key);
          const isArtworkKey = key.startsWith('web-artwork:')
            && retainedTrackIds.has(key.slice('web-artwork:'.length));
          const isCustomArtworkKey = key.startsWith('web-custom-artwork:')
            && retainedTrackIds.has(key.slice('web-custom-artwork:'.length));
          const isMetadataKey = (() => {
            if (!key.startsWith(WEB_METADATA_PREFIX)) return false;
            const suffix = key.slice(WEB_METADATA_PREFIX.length);
            if (suffix.startsWith('artwork:')) {
              return retainedTrackIds.has(suffix.slice('artwork:'.length));
            }
            if (suffix.startsWith('custom-artwork:')) {
              return retainedTrackIds.has(suffix.slice('custom-artwork:'.length));
            }
            return retainedTrackIds.has(suffix);
          })();
          if (!isTrackKey && !isArtworkKey && !isCustomArtworkKey && !isMetadataKey) store.delete(key);
        }
      };
      return request;
    });
  } catch (error) {
    throw describeIndexedDbError(error);
  }
}
