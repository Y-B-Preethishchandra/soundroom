import assert from 'node:assert/strict';
import test from 'node:test';

import { withTimeout } from '../src/withTimeout';

test('withTimeout rejects stuck operations and runs timeout cleanup', async () => {
  let cleanedUp = false;
  await assert.rejects(
    withTimeout(
      new Promise<never>(() => {}),
      5,
      'Audio metadata read timed out.',
      () => {
        cleanedUp = true;
      },
    ),
    /Audio metadata read timed out/,
  );
  assert.equal(cleanedUp, true);
});

test('withTimeout clears its timer when the operation completes', async () => {
  assert.equal(await withTimeout(Promise.resolve('done'), 5_000, 'Timed out'), 'done');
});
