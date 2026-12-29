import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addPickIfRoom, countLivePicks, samePick, unchangedIds } from './picks.ts';
import type { Pick } from './config.ts';

const pick = (id: string, over: Partial<Pick> = {}): Pick => ({ id, postId: 't3_a', note: '', by: 'mod', at: 1, showName: false, ...over });

function fakeStore(initial: Pick[], beforeCount?: () => void) {
  const m = new Map(initial.map((p) => [p.id, p]));
  return {
    m,
    addIfAbsent: async (p: Pick) => (m.has(p.id) ? false : (m.set(p.id, p), true)),
    count: async () => {
      beforeCount?.();
      return m.size;
    },
    del: async (ids: string[]) => void ids.forEach((i) => m.delete(i)),
  };
}

test('a pick with room is added', async () => {
  const s = fakeStore([pick('t3_x')]);
  assert.equal(await addPickIfRoom(s, pick('t3_y'), 2), 'added');
  assert.equal(s.m.size, 2);
});

test('an existing pick is left as it is', async () => {
  const s = fakeStore([pick('t3_x', { note: 'keep' })]);
  assert.equal(await addPickIfRoom(s, pick('t3_x', { note: 'new' }), 5), 'exists');
  assert.equal(s.m.get('t3_x')!.note, 'keep');
});

test('a full week refuses the pick even if it had room when the form opened', async () => {
  const s = fakeStore([pick('t3_x'), pick('t3_y')]);
  assert.equal(await addPickIfRoom(s, pick('t3_z'), 2), 'full');
  assert.deepEqual([...s.m.keys()], ['t3_x', 't3_y']);
});

test('another mod filling the last slot during the save leaves the week at the limit', async () => {
  const s = fakeStore([pick('t3_x')], () => {
    if (!s.m.has('t3_other')) s.m.set('t3_other', pick('t3_other'));
  });
  // Our write makes 2, the other mod's lands before the count: 3 > 2, ours is taken back.
  assert.equal(await addPickIfRoom(s, pick('t3_y'), 2), 'full');
  assert.ok(s.m.size <= 2);
});

test('unchangedIds skips edited, re-added and already-gone picks', () => {
  const snap = [pick('a'), pick('b', { note: 'old' }), pick('c'), pick('d')];
  const current = new Map<string, Pick>([
    ['a', pick('a')],
    ['b', pick('b', { note: 'new' })],
    ['c', pick('c', { at: 9 })],
  ]);
  assert.deepEqual(unchangedIds(snap, current), ['a']);
  assert.ok(samePick(pick('a'), pick('a')));
});

test('the cap counts live picks the way the week form does', async () => {
  const stored = Array.from({ length: 27 }, (_, i) => pick(`t3_${i}`));
  const dead = new Set(stored.slice(0, 5).map((p) => p.id));
  const n = await countLivePicks(
    async () => stored,
    async (id) => ({ item: dead.has(id) ? null : { id } }),
  );
  assert.equal(n, 22);
  assert.ok(n < 25, 'room left even though 27 are stored');
});

test('with 25 live picks the week is full, dead ones do not make room', async () => {
  const stored = Array.from({ length: 30 }, (_, i) => pick(`t3_${i}`));
  const n = await countLivePicks(
    async () => stored,
    async (id) => ({ item: Number(id.slice(3)) < 25 ? { id } : null }),
  );
  assert.equal(n, 25);
});
