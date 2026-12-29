import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEdit, canEditAll } from './perms.ts';

const base = { username: 'modann', pickBy: 'modann', isMod: true, perms: [] as string[] };

test('a mod edits their own pick with no permissions', () => {
  assert.equal(canEdit(base), true);
  assert.equal(canEdit({ ...base, pickBy: 'ModAnn' }), true);
});

test("another mod's pick needs posts or all", () => {
  const other = { ...base, pickBy: 'sam' };
  assert.equal(canEdit(other), false);
  assert.equal(canEdit({ ...other, perms: ['wiki', 'flair'] }), false);
  assert.equal(canEdit({ ...other, perms: ['posts'] }), true);
  assert.equal(canEdit({ ...other, perms: ['all'] }), true);
});

test('a non-mod never edits, even their own pick or with perms', () => {
  assert.equal(canEdit({ ...base, isMod: false }), false);
  assert.equal(canEdit({ ...base, isMod: false, perms: ['all'] }), false);
});

test('an empty username matches nobody', () => {
  assert.equal(canEdit({ ...base, username: '', pickBy: '' }), false);
});

test('canEditAll', () => {
  assert.equal(canEditAll([]), false);
  assert.equal(canEditAll(['mail']), false);
  assert.equal(canEditAll(['posts']), true);
  assert.equal(canEditAll(['all']), true);
});
