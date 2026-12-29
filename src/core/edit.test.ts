import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdit, republished } from './edit.ts';
import { PICKS_TTL_SECONDS, TTL_SECONDS, weekTtlSeconds } from './config.ts';
import type { EditDeps, EditInput } from './edit.ts';
import type { Pick } from './config.ts';

const WK = '2026-12-21';
const base: Pick = { id: 't3_a', postId: 't3_a', note: 'old', by: 'modann', at: 1, showName: false };

function world(
  over: {
    pick?: Partial<Pick> | null;
    week?: { outcome: string; postId?: string } | null;
    delFails?: boolean;
    republishOk?: boolean;
    republishThrows?: boolean;
    stale?: boolean;
  } = {},
) {
  const picks = new Map<string, Pick>();
  if (over.pick !== null) picks.set(base.id, { ...base, ...over.pick });
  const w = {
    picks,
    deleted: [] as string[],
    republished: [] as string[],
    stale: new Set<string>(over.stale ? [WK] : []),
    deps: null as unknown as EditDeps,
  };
  w.deps = {
    store: {
      getPick: async (_wk, id) => picks.get(id) ?? null,
      patchPick: async (_wk, id, fields) => {
        const p = picks.get(id);
        if (p) picks.set(id, { ...p, ...fields });
        return Boolean(p);
      },
      delPicks: async (_wk, ids) => void ids.forEach((i) => picks.delete(i)),
      getWeek: async () => over.week ?? null,
      isStale: async (wk) => w.stale.has(wk),
      markStale: async (wk) => void w.stale.add(wk),
    },
    reddit: {
      deleteComment: async (id) => {
        if (over.delFails) throw new Error('nope');
        w.deleted.push(id);
      },
    },
    republish: async (wk) => {
      w.republished.push(wk);
      if (over.republishThrows) throw new Error('boom');
      const ok = over.republishOk !== false;
      if (ok) w.stale.delete(wk); // as runWeekly does on a good update
      return ok;
    },
    log: () => {},
  };
  return w;
}

const input = (over: Partial<EditInput> = {}): EditInput => ({
  weekKey: WK,
  pickId: 't3_a',
  username: 'modann',
  perms: [],
  isMod: true,
  note: 'new',
  drop: false,
  now: 5,
  ...over,
});

test('a mod edits their own pick and the edit is recorded', async () => {
  const w = world();
  assert.equal(await applyEdit(w.deps, input({ showName: true })), 'saved');
  const p = w.picks.get('t3_a')!;
  assert.equal(p.note, 'new');
  assert.equal(p.showName, true);
  assert.equal(p.editedBy, 'modann');
  assert.equal(p.editedAt, 5);
  assert.deepEqual(w.republished, []);
});

test('the note is collapsed to one line before it is stored', async () => {
  const w = world();
  await applyEdit(w.deps, input({ note: '  two\n lines  ' }));
  assert.equal(w.picks.get('t3_a')!.note, 'two lines');
});

test('another mod needs Posts or All; Posts changes the note but never the name', async () => {
  const none = world();
  assert.equal(await applyEdit(none.deps, input({ username: 'other' })), 'forbidden');
  assert.equal(none.picks.get('t3_a')!.note, 'old');
  assert.equal(await applyEdit(none.deps, input({ username: 'other', perms: ['config'] })), 'forbidden');

  const posts = world();
  assert.equal(await applyEdit(posts.deps, input({ username: 'other', perms: ['posts'], showName: true })), 'saved');
  const p = posts.picks.get('t3_a')!;
  assert.equal(p.note, 'new');
  assert.equal(p.showName, false);
  assert.equal(p.editedBy, 'other');

  const all = world();
  assert.equal(await applyEdit(all.deps, input({ username: 'other', perms: ['all'], drop: true })), 'removed');
  assert.equal(all.picks.size, 0);
});

test('a non-mod is forbidden even for their own pick', async () => {
  const w = world();
  assert.equal(await applyEdit(w.deps, input({ isMod: false })), 'forbidden');
  assert.equal(w.picks.get('t3_a')!.note, 'old');
});

test('a pick that is not there is missing', async () => {
  const w = world({ pick: null });
  assert.equal(await applyEdit(w.deps, input()), 'missing');
});

test('a note over 200 characters is refused and nothing changes', async () => {
  const w = world();
  assert.equal(await applyEdit(w.deps, input({ note: 'x'.repeat(201) })), 'tooLong');
  assert.equal(w.picks.get('t3_a')!.note, 'old');
  assert.equal(await applyEdit(w.deps, input({ note: 'x'.repeat(200) })), 'saved');
});

test('no change writes nothing and does not republish', async () => {
  const w = world({ week: { outcome: 'posted', postId: 't3_up' } });
  assert.equal(await applyEdit(w.deps, input({ note: 'old' })), 'saved');
  assert.equal(w.picks.get('t3_a')!.editedBy, undefined);
  assert.deepEqual(w.republished, []);
});

test('removing a pick with a comment deletes the comment; a failing delete still removes', async () => {
  const w = world({ pick: { commentId: 'c_1' } });
  assert.equal(await applyEdit(w.deps, input({ drop: true })), 'removed');
  assert.deepEqual(w.deleted, ['c_1']);
  assert.equal(w.picks.size, 0);

  const bad = world({ pick: { commentId: 'c_1' }, delFails: true });
  assert.equal(await applyEdit(bad.deps, input({ drop: true })), 'removed');
  assert.equal(bad.picks.size, 0);
});

test('a drop ignores the note, even a too long one', async () => {
  const w = world();
  assert.equal(await applyEdit(w.deps, input({ drop: true, note: 'x'.repeat(500) })), 'removed');
});

test('a published week is republished after a save or a removal, an unpublished one is not', async () => {
  const up = world({ week: { outcome: 'unpinned', postId: 't3_up' } });
  await applyEdit(up.deps, input());
  assert.deepEqual(up.republished, [WK]);
  const gone = world({ week: { outcome: 'posted', postId: 't3_up' } });
  await applyEdit(gone.deps, input({ drop: true }));
  assert.deepEqual(gone.republished, [WK]);
  const coming = world({ week: { outcome: 'failed' } });
  await applyEdit(coming.deps, input());
  assert.deepEqual(coming.republished, []);
});

test('a forbidden edit never republishes', async () => {
  const w = world({ week: { outcome: 'posted', postId: 't3_up' } });
  await applyEdit(w.deps, input({ username: 'other' }));
  assert.deepEqual(w.republished, []);
});

test('an edit whose republish did not go through is kept and answers pending', async () => {
  const refused = world({ week: { outcome: 'posted', postId: 't3_up' }, republishOk: false });
  assert.equal(await applyEdit(refused.deps, input()), 'pending');
  assert.equal(refused.picks.get('t3_a')!.note, 'new');

  const threw = world({ week: { outcome: 'posted', postId: 't3_up' }, republishThrows: true });
  assert.equal(await applyEdit(threw.deps, input({ drop: true })), 'pending');
  assert.equal(threw.picks.size, 0);
});

test('republished is false for a failed or busy run only', () => {
  assert.equal(republished('failed'), false);
  assert.equal(republished('busy'), false);
  for (const o of ['posted', 'unpinned', 'empty']) assert.equal(republished(o), true);
});

test('a published week record outlives the 30 day record of other outcomes', () => {
  assert.equal(weekTtlSeconds('posted'), PICKS_TTL_SECONDS);
  assert.equal(weekTtlSeconds('unpinned'), PICKS_TTL_SECONDS);
  assert.equal(weekTtlSeconds('failed'), TTL_SECONDS);
  assert.equal(weekTtlSeconds('empty'), TTL_SECONDS);
  assert.ok(weekTtlSeconds('posted') > TTL_SECONDS);
});

test('a republish that does not go through marks the week; the next save, even unchanged, retries it', async () => {
  const w = world({ week: { outcome: 'posted', postId: 't3_up' }, republishOk: false });
  assert.equal(await applyEdit(w.deps, input()), 'pending');
  assert.ok(w.stale.has(WK));

  const retry = world({ week: { outcome: 'posted', postId: 't3_up' }, stale: true });
  assert.equal(await applyEdit(retry.deps, input({ note: 'old' })), 'saved');
  assert.deepEqual(retry.republished, [WK]);
  assert.equal(retry.stale.size, 0);
  assert.equal(retry.picks.get('t3_a')!.editedBy, undefined);
});

test('removing an already removed pick from a marked week still retries the republish', async () => {
  const w = world({ pick: null, week: { outcome: 'posted', postId: 't3_up' }, stale: true });
  assert.equal(await applyEdit(w.deps, input({ drop: true })), 'missing');
  assert.deepEqual(w.republished, [WK]);
  const clean = world({ pick: null, week: { outcome: 'posted', postId: 't3_up' } });
  await applyEdit(clean.deps, input({ drop: true }));
  assert.deepEqual(clean.republished, []);
});
