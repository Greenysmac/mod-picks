import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pick } from './config.ts';
import { buildMe, parseEditBody } from './me.ts';

const pick = (id: string, by: string, extra: Partial<Pick> = {}): Pick => ({
  id, postId: 't3_x', note: 'n', by, at: 1, showName: false, ...extra,
});

test('non-mod gets only isMod false', () => {
  assert.deepEqual(buildMe({ isMod: false, username: 'a', perms: ['all'], picks: [pick('t3_1', 'a')] }), { isMod: false });
});

test('mod without permissions sees only their own picks', () => {
  const r = buildMe({ isMod: true, username: 'Ann', perms: ['flair'], picks: [pick('t3_1', 'ann'), pick('t3_2', 'bob')] });
  assert.ok(r.isMod);
  assert.deepEqual(Object.keys(r.editable), ['t3_1']);
  assert.equal(r.canEditAll, false);
});

test('mod with posts permission sees all, with fields', () => {
  const r = buildMe({
    isMod: true, username: 'ann', perms: ['posts'],
    picks: [pick('t3_1', 'ann', { commentId: 't1_c' }), pick('t3_2', 'bob', { editedBy: 'ann', editedAt: 5 })],
  });
  assert.ok(r.isMod);
  assert.equal(r.canEditAll, true);
  assert.equal(r.editable['t3_1']?.hasComment, true);
  assert.equal(r.editable['t3_2']?.editedBy, 'ann');
  assert.equal(r.editable['t3_2']?.showName, false);
});

test('parseEditBody', () => {
  assert.equal(parseEditBody(null), null);
  assert.equal(parseEditBody({ note: 'x' }), null);
  assert.deepEqual(parseEditBody({ pickId: 'a', note: 3, drop: 'yes', showName: true }), { pickId: 'a', note: '', drop: false, showName: true });
});

test('mods learn whether the name field shows and whether the week needs a republish', () => {
  const on = buildMe({ isMod: true, username: 'ann', perms: [], picks: [] });
  assert.ok(on.isMod);
  assert.equal(on.showNameAllowed, true);
  assert.equal(on.stale, false);
  const off = buildMe({ isMod: true, username: 'ann', perms: [], picks: [], showNameAllowed: false, stale: true });
  assert.ok(off.isMod);
  assert.equal(off.showNameAllowed, false);
  assert.equal(off.stale, true);
});
