import assert from 'node:assert/strict';
import test from 'node:test';

import {
  describeIndexedDbError,
  loadWebArtwork,
  loadWebAudio,
  loadWebCustomArtwork,
  reconcileWebAudioLibrary,
  saveWebArtwork,
  saveWebAudio,
  saveWebCustomArtwork,
} from '../webAudioLibrary';

function installFakeIndexedDb(initialEntries: Record<string, unknown> = {}) {
  const entries = new Map<string, unknown>(Object.entries(initialEntries));
  const previousIndexedDb = globalThis.indexedDB;

  const makeRequest = <T>(execute: () => T) => {
    const request: {
      result?: T;
      error: unknown;
      onsuccess: ((event: Event) => void) | null;
      onerror: ((event: Event) => void) | null;
      _run: () => void;
    } = {
      error: null,
      onsuccess: null,
      onerror: null,
      _run: () => {
        try {
          request.result = execute();
          request.onsuccess?.({} as Event);
        } catch (error) {
          request.error = error;
          request.onerror?.({} as Event);
        }
      },
    };
    return request;
  };

  const fakeIndexedDb = {
    open: () => {
      const openRequest: {
        result: unknown;
        error: unknown;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = {
        result: {
          onversionchange: null,
          close: () => undefined,
          createObjectStore: () => undefined,
          transaction: () => {
            const requests: Array<{ _run: () => void }> = [];
            const tx: {
              error: unknown;
              oncomplete: (() => void) | null;
              onerror: (() => void) | null;
              onabort: (() => void) | null;
              abort: () => void;
              objectStore: () => unknown;
            } = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort: () => {
                queueMicrotask(() => tx.onabort?.());
              },
              objectStore: () => ({
                put: (value: unknown, key: string) => {
                  const req = makeRequest(() => {
                    entries.set(key, value);
                    return key;
                  });
                  requests.push(req);
                  return req;
                },
                get: (key: string) => {
                  const req = makeRequest(() => entries.get(key));
                  requests.push(req);
                  return req;
                },
                delete: (key: string) => {
                  const req = makeRequest(() => {
                    entries.delete(key);
                    return undefined;
                  });
                  requests.push(req);
                  return req;
                },
                getAllKeys: () => {
                  const req = makeRequest(() => [...entries.keys()]);
                  requests.push(req);
                  return req;
                },
              }),
            };
            queueMicrotask(() => {
              // Drain all requests including ones queued inside onsuccess handlers.
              while (requests.length > 0) {
                const next = requests.shift();
                next?._run();
              }
              tx.oncomplete?.();
            });
            return tx;
          },
        },
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => openRequest.onsuccess?.());
      return openRequest;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: fakeIndexedDb,
  });

  return {
    entries,
    restore: () => {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: previousIndexedDb,
      });
    },
  };
}

test('reconcileWebAudioLibrary runs request handler and prunes incomplete and orphan entries', async (t) => {
  const { entries, restore } = installFakeIndexedDb({
    'orphan-track': new Blob(['orphan']),
    'web-meta:orphan-track': { kind: 'track' },
    'web-artwork:orphan-track': new Blob(['art']),
    'web-custom-artwork:orphan-track': new Blob(['custom']),
    'web-meta:artwork:orphan-track': { kind: 'artwork' },
    'web-meta:custom-artwork:orphan-track': { kind: 'custom-artwork' },
    'missing-meta': new Blob(['no-meta']),
    'web-meta:missing-blob': { kind: 'track' },
    'unknown-stale-key': 'stale',
  });
  t.after(restore);

  await saveWebAudio('valid', new Blob(['audio-data'], { type: 'audio/mpeg' }));
  await saveWebArtwork('valid', new Blob(['art-data'], { type: 'image/png' }));
  await saveWebCustomArtwork('valid', new Blob(['custom-data'], { type: 'image/jpeg' }));

  await reconcileWebAudioLibrary(['valid', 'missing-meta', 'missing-blob']);

  assert.deepEqual([...entries.keys()].sort(), [
    'valid',
    'web-artwork:valid',
    'web-custom-artwork:valid',
    'web-meta:artwork:valid',
    'web-meta:custom-artwork:valid',
    'web-meta:valid',
  ]);
  assert.ok(await loadWebAudio('valid'));
  assert.ok(await loadWebArtwork('valid'));
  assert.ok(await loadWebCustomArtwork('valid'));
});

test('describeIndexedDbError translates quota and privacy DOMExceptions cleanly', () => {
  const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
  const securityError = new DOMException('Blocked', 'SecurityError');

  assert.match(describeIndexedDbError(quotaError).message, /Browser storage is full/);
  assert.match(describeIndexedDbError(securityError).message, /privacy or private-browsing/);
});
