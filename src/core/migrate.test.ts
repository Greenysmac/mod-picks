import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrateQuietly } from './migrate.ts';

test('runs the migration once per call', async () => {
  let n = 0;
  await migrateQuietly(async () => void n++, () => {});
  assert.equal(n, 1);
});

test('a failing migration is logged and does not throw', async () => {
  const logs: string[] = [];
  await migrateQuietly(async () => { throw new TypeError('x'); }, (m) => logs.push(m));
  assert.deepEqual(logs, ['migrateOldPicks failed: TypeError']);
});
