import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countWaiting, republishStale, rollFailedWeeks, runWeekly } from './weekly.ts';
import type { CardsData } from './cards.ts';
import type { LastPost, Resolved, WeeklyDeps, WeeklySettings } from './weekly.ts';
import type { Item, Pick } from './config.ts';
import type { WeekRecord } from './forms.ts';

const NOW = Date.UTC(2026, 11, 7, 14, 0, 1); // Mon 2026-12-07 14:00:01 UTC
const WK = '2026-11-30';

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id,
  kind: id.startsWith('t1_') ? 'comment' : 'post',
  postId: id.startsWith('t1_') ? 't3_a' : id,
  title: `Title of ${id}`,
  author: 'someone',
  url: `https://www.reddit.com/r/c/comments/${id}/`,
  excerpt: 'Some body text.',
  ...over,
});
const pick = (id: string, at: number, note = ''): Pick => ({
  id,
  postId: id.startsWith('t1_') ? 't3_a' : id,
  note,
  by: 'mod',
  at,
  showName: false,
});

type World = {
  deps: WeeklyDeps;
  picks: Map<string, Pick>;
  weeks: Map<string, WeekRecord>;
  last: { value: LastPost | null };
  submitted: { title: string; body: string }[];
  retries: { id: string; runAt: number }[];
  summarizeCalls: Item[][];
  distinguished: string[];
  logs: string[];
  held: Set<string>;
  cardsStored: { postId: string; data: CardsData }[];
  otherPicks: Map<string, Map<string, Pick>>;
  updates: { postId: string; title: string; body: string; cards: CardsData }[];
  comments: { id: string; text: string }[];
  /** Week key to when it was marked. */
  stale: Map<string, number>;
};

function world(
  initial: Pick[],
  opts: {
    dead?: string[];
    threw?: string[];
    submit?: (title: string, body: string) => Promise<string>;
    summarize?: (items: Item[]) => Promise<Map<string, string>>;
    settings?: Partial<WeeklySettings>;
    pin?: () => Promise<number | null>;
    delPicks?: (ids: string[]) => Promise<void>;
    updatable?: boolean; // gives the run update/exists/commentOnPick
    exists?: boolean;
    existsThrows?: boolean;
    comment?: (item: Item) => Promise<string>;
    distinguish?: () => Promise<void>;
    setCards?: () => Promise<void>;
    now?: number;
  } = {},
): World {
  const picks = new Map(initial.map((p) => [p.id, p]));
  const otherPicks = new Map<string, Map<string, Pick>>();
  const forWeek = (wk: string) => (wk === WK ? picks : (otherPicks.get(wk) ?? otherPicks.set(wk, new Map()).get(wk)!));
  const updates: World['updates'] = [];
  const comments: World['comments'] = [];
  const weeks = new Map<string, WeekRecord>();
  const last = { value: null as LastPost | null };
  const submitted: { title: string; body: string }[] = [];
  const retries: { id: string; runAt: number }[] = [];
  const summarizeCalls: Item[][] = [];
  const distinguished: string[] = [];
  const logs: string[] = [];
  const held = new Set<string>();
  const cardsStored: { postId: string; data: CardsData }[] = [];
  const stale = new Map<string, number>();
  const deps: WeeklyDeps = {
    now: () => opts.now ?? NOW,
    subredditName: 'colorists',
    store: {
      getPicks: async (wk) => [...forWeek(wk).values()],
      putPicks: async (wk, ps) => void ps.forEach((p) => forWeek(wk).set(p.id, p)),
      delPicks: async (wk, ids) => {
        if (opts.delPicks) return opts.delPicks(ids);
        ids.forEach((i) => forWeek(wk).delete(i));
      },
      claimWeek: async (wk) => (held.has(wk) ? false : (held.add(wk), true)),
      releaseWeek: async (wk) => void held.delete(wk),
      getWeek: async (wk) => weeks.get(wk) ?? null,
      setWeek: async (wk, r) => void weeks.set(wk, r),
      getLast: async () => last.value,
      setLast: async (l) => void (last.value = l),
      setCards: async (postId, data) => {
        if (opts.setCards) return opts.setCards();
        cardsStored.push({ postId, data });
      },
      isStale: async (wk) => stale.has(wk),
      markStale: async (wk) => void stale.set(wk, opts.now ?? NOW),
      clearStale: async (wk, before) => {
        if ((stale.get(wk) ?? Infinity) < before) stale.delete(wk);
      },
      staleWeeks: async () => [...stale.keys()],
    },
    reddit: {
      resolve: async (id): Promise<Resolved> => {
        if (opts.threw?.includes(id)) throw new Error('boom');
        if (opts.dead?.includes(id)) return { item: null, threw: false };
        return { item: item(id), threw: false };
      },
      submit: async (title, body) => {
        if (opts.submit) return opts.submit(title, body);
        submitted.push({ title, body });
        return 't3_new';
      },
      distinguish: async (id) => {
        if (opts.distinguish) return opts.distinguish();
        distinguished.push(id);
      },
      pin: opts.pin ?? (async () => 1),
      ...(opts.updatable
        ? {
            update: async (postId: string, title: string, body: string, cards: CardsData) => {
              updates.push({ postId, title, body, cards });
            },
            exists: async () => {
              if (opts.existsThrows) throw new Error('reddit down');
              return opts.exists !== false;
            },
            commentOnPick: async (it: Item, text: string) => {
              if (opts.comment) return opts.comment(it);
              comments.push({ id: it.id, text });
              return 'c_' + it.id;
            },
          }
        : {}),
    },
    ai: {
      summarize: async (items) => {
        summarizeCalls.push(items);
        if (opts.summarize) return opts.summarize(items);
        return new Map(items.map((i) => [i.id, `Covers ${i.id}.`]));
      },
    },
    settings: async () => ({
      postTitle: 'Mod picks ({week})',
      intro: 'Intro.',
      reminders: '',
      aiSummaries: true,
      geminiKey: 'key',
      geminiModel: 'gemini-4-hydrogen',
      ...opts.settings,
    }),
    scheduleRetry: async (job) => void retries.push(job),
    log: (m) => void logs.push(m),
  };
  return { deps, picks, weeks, last, submitted, retries, summarizeCalls, distinguished, logs, held, cardsStored, otherPicks, updates, comments, stale };
}

test('posts, and keeps every pick stored', async () => {
  const w = world([pick('t3_a', 1, 'note'), pick('t1_b', 2)], {
    submit: async (title, body) => {
      w.submitted.push({ title, body });
      w.picks.set('t3_late', pick('t3_late', 99)); // added during the run
      return 't3_new';
    },
  });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.submitted.length, 1);
  assert.equal(w.submitted[0]!.title, 'Mod picks (Nov 30 to Dec 6)');
  assert.ok(w.submitted[0]!.body.includes('Mod note: note'));
  assert.ok(w.submitted[0]!.body.includes('AI summary: Covers t1_b.'));
  assert.deepEqual([...w.picks.keys()].sort(), ['t1_b', 't3_a', 't3_late']);
  assert.deepEqual(w.weeks.get(WK), { outcome: 'posted', postId: 't3_new', count: 2, at: NOW });
  assert.deepEqual(w.last.value, { postId: 't3_new', slot: 1 });
  assert.deepEqual(w.distinguished, ['t3_new']);
  assert.equal(w.retries.length, 0);
});

test('picks post in the order they were picked', async () => {
  const w = world([pick('t3_b', 20), pick('t3_a', 10)]);
  await runWeekly(w.deps, { attempt: 1 });
  const body = w.submitted[0]!.body;
  assert.ok(body.indexOf('t3_a') < body.indexOf('t3_b'));
});

test('empty week submits nothing and leaves last alone', async () => {
  const w = world([]);
  w.last.value = { postId: 't3_old', slot: 2 };
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'empty');
  assert.equal(w.submitted.length, 0);
  assert.deepEqual(w.last.value, { postId: 't3_old', slot: 2 });
  assert.equal(w.weeks.get(WK)!.outcome, 'empty');
  assert.equal(w.retries.length, 0);
});

test('all picks dead: empty week, the dead picks are deleted', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2)], { dead: ['t3_a', 't3_b'] });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'empty');
  assert.equal(w.submitted.length, 0);
  assert.equal(w.picks.size, 0);
});

test('some dead: they are dropped and the list renumbers', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2), pick('t3_c', 3)], { dead: ['t3_b'] });
  await runWeekly(w.deps, { attempt: 1 });
  const body = w.submitted[0]!.body;
  assert.ok(body.includes('1. **[Title of t3\\_a]'));
  assert.ok(body.includes('2. **[Title of t3\\_c]'));
  assert.ok(!body.includes('t3\\_b') && !body.includes('t3_b'));
});

test('every fetch threw: failed, retry scheduled, picks kept', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2)], { threw: ['t3_a', 't3_b'] });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual(r, { outcome: 'failed', reason: "Reddit didn't answer" });
  assert.equal(w.submitted.length, 0);
  assert.equal(w.picks.size, 2);
  assert.equal(w.retries.length, 1);
});

test('one fetch threw: that pick waits for next time', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2)], { threw: ['t3_b'] });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'posted');
  assert.ok(!w.submitted[0]!.body.includes('t3_b'));
  assert.deepEqual([...w.picks.keys()].sort(), ['t3_a', 't3_b']);
});

test('submit throws on attempt 1: retry scheduled, picks kept, failed written', async () => {
  const w = world([pick('t3_a', 1)], {
    submit: async () => {
      throw new Error('RATELIMIT: try again\nin 9 minutes ' + 'x'.repeat(200));
    },
  });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'failed');
  assert.equal(r.reason, 'Reddit refused the post');
  assert.equal(w.picks.size, 1);
  assert.deepEqual(w.retries, [{ id: 'retry-' + WK, runAt: NOW + 60 * 60 * 1000 }]);
  assert.equal(w.weeks.get(WK)!.outcome, 'failed');
  assert.equal(w.last.value, null);
});

test('submit throws on attempt 2: no second retry', async () => {
  const w = world([pick('t3_a', 1)], {
    submit: async () => {
      throw new Error('nope');
    },
  });
  const r = await runWeekly(w.deps, { attempt: 2 });
  assert.deepEqual(r, { outcome: 'failed', reason: 'Reddit refused the post' });
  assert.equal(w.retries.length, 0);
  assert.equal(w.picks.size, 1);
});

test('a second run for a posted week submits nothing', async () => {
  const w = world([pick('t3_a', 1)]);
  await runWeekly(w.deps, { attempt: 1 });
  w.picks.set('t3_b', pick('t3_b', 5));
  const r = await runWeekly(w.deps, { attempt: 2 });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.submitted.length, 1);
});

test('a failed week is retried, and force runs past a posted record', async () => {
  const w = world([pick('t3_a', 1)]);
  w.weeks.set(WK, { outcome: 'failed', reason: 'x' });
  assert.equal((await runWeekly(w.deps, { attempt: 2 })).outcome, 'posted');
  w.picks.set('t3_b', pick('t3_b', 5));
  assert.equal((await runWeekly(w.deps, { attempt: 2 })).outcome, 'posted');
  assert.equal(w.submitted.length, 1);
  assert.equal((await runWeekly(w.deps, { attempt: 2, weekKey: WK })).outcome, 'posted');
  assert.equal(w.submitted.length, 2);
});

test('ai.summarize throwing still posts with notes and bare titles', async () => {
  const w = world([pick('t3_a', 1, 'my note'), pick('t3_b', 2)], {
    summarize: async () => {
      throw new Error('gemini down');
    },
  });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'posted');
  const body = w.submitted[0]!.body;
  assert.ok(body.includes('Mod note: my note'));
  assert.ok(!body.includes('AI summary:'));
  assert.ok(w.logs.some((l) => l.includes('summaries failed')));
  assert.ok(w.logs.every((l) => !l.includes('gemini down')));
});

test('AI off never calls summarize, and only noteless picks are sent when on', async () => {
  const off = world([pick('t3_a', 1)], { settings: { aiSummaries: false } });
  await runWeekly(off.deps, { attempt: 1 });
  assert.equal(off.summarizeCalls.length, 0);
  assert.ok(!off.submitted[0]!.body.includes('AI summary:'));

  const noKey = world([pick('t3_a', 1)], { settings: { geminiKey: '   ' } });
  await runWeekly(noKey.deps, { attempt: 1 });
  assert.equal(noKey.summarizeCalls.length, 0);

  const allNotes = world([pick('t3_a', 1, 'n')]);
  await runWeekly(allNotes.deps, { attempt: 1 });
  assert.equal(allNotes.summarizeCalls.length, 0);

  const on = world([pick('t3_a', 1, 'n'), pick('t3_b', 2)]);
  await runWeekly(on.deps, { attempt: 1 });
  assert.equal(on.summarizeCalls.length, 1);
  assert.deepEqual(on.summarizeCalls[0]!.map((i) => i.id), ['t3_b']);
});

test('a throw after submit schedules nothing', async () => {
  const w = world([pick('t3_a', 1)], {
    distinguish: async () => {
      throw new Error('mod badge failed');
    },
    pin: async () => {
      throw new Error('pin failed');
    },
  });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'unpinned');
  assert.equal(w.retries.length, 0);
  assert.equal(w.submitted.length, 1);
  assert.equal(w.weeks.get(WK)!.outcome, 'unpinned');
  assert.deepEqual(w.last.value, { postId: 't3_new', slot: null });
});

test('a post that could not be pinned is recorded as unpinned', async () => {
  const w = world([pick('t3_a', 1)], { pin: async () => null });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'unpinned');
  assert.equal(w.weeks.get(WK)!.outcome, 'unpinned');
  assert.equal(w.weeks.get(WK)!.postId, 't3_new');
  assert.deepEqual(w.last.value, { postId: 't3_new', slot: null });
});

test('the run lands on the right week when the cron fires 30 s early', async () => {
  const w = world([pick('t3_a', 1)]);
  w.deps.now = () => NOW - 31 * 1000;
  await runWeekly(w.deps, { attempt: 1 });
  assert.equal(w.weeks.has(WK), true);
});

test('logs carry no note or post text', async () => {
  const w = world([pick('t3_a', 1, 'secret note')], {
    submit: async () => {
      throw new Error('bad');
    },
  });
  await runWeekly(w.deps, { attempt: 1 });
  assert.ok(w.logs.every((l) => !l.includes('secret note') && !l.includes('Title of')));
});

test('overlapping runs submit once', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const w = world([pick('t3_a', 1)], {
    submit: async (title, body) => {
      await gate;
      w.submitted.push({ title, body });
      return 't3_new';
    },
  });
  const first = runWeekly(w.deps, { attempt: 1 });
  const second = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(second.outcome, 'busy');
  release();
  assert.equal((await first).outcome, 'posted');
  assert.equal(w.submitted.length, 1);
  assert.equal(w.held.size, 0, 'the claim is released');
});

test('the claim is released after a failed run, so the retry can go', async () => {
  const w = world([pick('t3_a', 1)], {
    submit: async () => {
      throw new Error('nope');
    },
  });
  assert.equal((await runWeekly(w.deps, { attempt: 1 })).outcome, 'failed');
  assert.equal(w.held.size, 0);
});

test('a run never clears picks, so a second run still has them', async () => {
  const w = world([pick('t3_a', 1, 'old'), pick('t3_b', 2)]);
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual([...w.picks.keys()].sort(), ['t3_a', 't3_b']);
});

test('an AI line is stored on the pick; a note-only pick gets none', async () => {
  const w = world([pick('t3_a', 1, 'note'), pick('t3_b', 2)]);
  await runWeekly(w.deps, { attempt: 1 });
  assert.equal(w.picks.get('t3_b')!.summary, 'Covers t3_b.');
  assert.equal(w.picks.get('t3_a')!.summary, undefined);
});

test('a republish summarizes only picks with neither a note nor a stored summary', async () => {
  const stored: Pick = { ...pick('t3_a', 1), summary: 'Stored line.' };
  const w = world([stored, pick('t3_b', 2), pick('t3_c', 3, 'note')]);
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual(w.summarizeCalls[0]!.map((i) => i.id), ['t3_b']);
  assert.ok(w.submitted[0]!.body.includes('AI summary: Stored line.'));
  assert.equal(w.picks.get('t3_a')!.summary, 'Stored line.');
});

test('a week with a post up is updated in place: no second post, no re-pin', async () => {
  const w = world([pick('t3_a', 1, 'note'), pick('t3_b', 2, 'two')], { updatable: true });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  w.last.value = { postId: 't3_up', slot: 1 };
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.submitted.length, 0);
  assert.equal(w.updates.length, 1);
  assert.equal(w.updates[0]!.postId, 't3_up');
  assert.equal(w.updates[0]!.cards.cards.length, 2);
  assert.equal(w.cardsStored[0]!.postId, 't3_up');
  assert.deepEqual(w.distinguished, []);
  assert.deepEqual(w.last.value, { postId: 't3_up', slot: 1 });
  assert.equal(w.weeks.get(WK)!.postId, 't3_up');
  assert.equal(w.weeks.get(WK)!.count, 2);
});

test('a scheduled run still skips a week that is already posted', async () => {
  const w = world([pick('t3_a', 1)], { updatable: true });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  assert.equal((await runWeekly(w.deps, { attempt: 1 })).outcome, 'posted');
  assert.equal(w.updates.length, 0);
  assert.equal(w.submitted.length, 0);
});

test('a republish by week key updates that week', async () => {
  const w = world([pick('t3_a', 1, 'n')], { updatable: true, now: NOW + 3 * 24 * 3600 * 1000 });
  w.weeks.set(WK, { outcome: 'unpinned', postId: 't3_up', count: 1, at: 5 });
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'unpinned');
  assert.equal(w.updates.length, 1);
  assert.equal(w.submitted.length, 0);
});

test('the week post was deleted: an edit or a retry puts up no new one', async () => {
  const w = world([pick('t3_a', 1)], { updatable: true, exists: false });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_gone', count: 1, at: 5 });
  assert.equal((await runWeekly(w.deps, { attempt: 2, weekKey: WK })).outcome, 'posted');
  assert.equal(w.updates.length, 0);
  assert.equal(w.submitted.length, 0);
});

test('a failed existence check neither posts again nor changes the week record', async () => {
  const w = world([pick('t3_a', 1)], { updatable: true, existsThrows: true });
  const rec: WeekRecord = { outcome: 'posted', postId: 't3_up', count: 1, at: 5 };
  w.weeks.set(WK, rec);
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'failed');
  assert.equal(w.submitted.length, 0);
  assert.equal(w.updates.length, 0);
  assert.deepEqual(w.weeks.get(WK), rec);
});

test('a republish with one failed lookup leaves the post, the picks and the record alone', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2)], { updatable: true, threw: ['t3_b'] });
  const rec: WeekRecord = { outcome: 'posted', postId: 't3_up', count: 2, at: 5 };
  w.weeks.set(WK, rec);
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'failed');
  assert.equal(w.updates.length, 0);
  assert.equal(w.submitted.length, 0);
  assert.equal(w.picks.size, 2);
  assert.deepEqual(w.weeks.get(WK), rec);
});

test('removing the last pick of a published week updates the post to no cards', async () => {
  const w = world([], { updatable: true });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.submitted.length, 0);
  assert.equal(w.updates.length, 1);
  assert.equal(w.updates[0]!.postId, 't3_up');
  assert.equal(w.updates[0]!.cards.cards.length, 0);
  assert.equal(w.cardsStored[0]!.data.cards.length, 0);
  assert.equal(w.weeks.get(WK)!.count, 0);
  assert.equal(w.weeks.get(WK)!.postId, 't3_up');
});

test('comments go on picks without one, are stored, and are not repeated', async () => {
  const w = world([pick('t3_a', 1), pick('t1_b', 2), { ...pick('t3_c', 3), commentId: 'c_old' }], { updatable: true });
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual(w.comments.map((c) => c.id), ['t3_a', 't1_b']);
  assert.ok(w.comments[0]!.text.startsWith('This post was picked by the mod team for ['));
  assert.ok(w.comments[0]!.text.includes('https://www.reddit.com/comments/new'));
  assert.ok(w.comments[1]!.text.startsWith('This comment was picked'));
  assert.equal(w.picks.get('t3_a')!.commentId, 'c_t3_a');
  assert.equal(w.picks.get('t3_c')!.commentId, 'c_old');
  await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(w.comments.length, 2);
});

test('pickComments off leaves no comments; a failing comment is logged and the run still posts', async () => {
  const off = world([pick('t3_a', 1)], { updatable: true, settings: { pickComments: false } });
  await runWeekly(off.deps, { attempt: 1 });
  assert.equal(off.comments.length, 0);

  const bad = world([pick('t3_a', 1), pick('t3_b', 2)], {
    updatable: true,
    comment: async (it) => {
      if (it.id === 't3_a') throw new Error('locked');
      return 'c_ok';
    },
  });
  const r = await runWeekly(bad.deps, { attempt: 1 });
  assert.equal(r.outcome, 'posted');
  assert.equal(bad.retries.length, 0);
  assert.equal(bad.picks.get('t3_a')!.commentId, undefined);
  assert.equal(bad.picks.get('t3_b')!.commentId, 'c_ok');
  assert.ok(bad.logs.some((l) => l.includes('pick comment failed')));
});

test('a failed week rolls its picks into the next run', async () => {
  const w = world([pick('t3_new', 50)]);
  w.weeks.set('2026-11-23', { outcome: 'failed', reason: 'x' });
  w.otherPicks.set('2026-11-23', new Map([['t3_old', pick('t3_old', 1)]]));
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual([...w.picks.keys()].sort(), ['t3_new', 't3_old']);
  assert.equal(w.otherPicks.get('2026-11-23')!.size, 0);
  assert.ok(w.submitted[0]!.body.includes('t3\\_old'));
});

test('a posted week does not roll its picks forward', async () => {
  const w = world([pick('t3_new', 50)]);
  w.weeks.set('2026-11-23', { outcome: 'posted', postId: 't3_x' });
  w.otherPicks.set('2026-11-23', new Map([['t3_old', pick('t3_old', 1)]]));
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual([...w.picks.keys()], ['t3_new']);
  assert.equal(w.otherPicks.get('2026-11-23')!.size, 1);
});

test('picker names follow the team setting and each pick', async () => {
  const shown: Pick = { ...pick('t3_a', 1, 'n'), showName: true };
  const hidden = pick('t3_b', 2, 'n');
  const w = world([shown, hidden]);
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual(w.cardsStored[0]!.data.cards.map((c) => c.pickedBy), ['mod', '']);
  const never = world([shown], { settings: { pickerNames: 'never' } });
  await runWeekly(never.deps, { attempt: 1 });
  assert.equal(never.cardsStored[0]!.data.cards[0]!.pickedBy, '');
});

test('a forced run on Sunday labels and records the week the upcoming Monday run covers', async () => {
  const SUN = Date.UTC(2026, 11, 6, 17, 0, 0); // Sun 2026-12-06 17:00 UTC
  const w = world([pick('t3_a', 1, 'note')], { now: SUN });
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.submitted[0]!.title, 'Mod picks (Nov 30 to Dec 6)');
  assert.equal(w.weeks.get(WK)?.outcome, 'posted');
  assert.equal(w.weeks.has('2026-11-23'), false); // the preceding week is untouched
});

test('a scheduled run on Monday keeps labelling the week just ended', async () => {
  const MON = Date.UTC(2026, 11, 7, 14, 0, 0);
  const w = world([pick('t3_a', 1, 'note')], { now: MON });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.submitted[0]!.title, 'Mod picks (Nov 30 to Dec 6)');
  assert.equal(w.weeks.get(WK)?.outcome, 'posted');
});

test('authors print bare by default and as u/name only when the mods turn credit on', async () => {
  const bare = world([pick('t3_a', 1, 'n')]);
  await runWeekly(bare.deps, { attempt: 1 });
  assert.ok(bare.submitted[0]!.body.includes('someone'));
  assert.ok(!bare.submitted[0]!.body.includes('u/someone'));

  const credited = world([pick('t3_a', 1, 'n')], { settings: { creditAuthors: true } });
  await runWeekly(credited.deps, { attempt: 1 });
  assert.ok(credited.submitted[0]!.body.includes('u/someone'));
});

test('cards are stored under the new post id', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2, 'note')]);
  await runWeekly(w.deps, { attempt: 1 });
  assert.equal(w.cardsStored.length, 1);
  assert.equal(w.cardsStored[0]!.postId, 't3_new');
  assert.equal(w.cardsStored[0]!.data.cards.length, 2);
  assert.equal(w.cardsStored[0]!.data.week, 'Nov 30 to Dec 6');
});

test('a throwing setCards is logged and the run still posts', async () => {
  const w = world([pick('t3_a', 1)], {
    setCards: async () => {
      throw new Error('redis down');
    },
  });
  const r = await runWeekly(w.deps, { attempt: 1 });
  assert.equal(r.outcome, 'posted');
  assert.equal(w.retries.length, 0);
  assert.equal(w.weeks.get(WK)!.outcome, 'posted');
  assert.ok(w.logs.includes('weekly: could not store cards (Error)'));
});

test('no cards are stored when submit fails', async () => {
  const w = world([pick('t3_a', 1)], {
    submit: async () => {
      throw new Error('refused');
    },
  });
  await runWeekly(w.deps, { attempt: 1 });
  assert.equal(w.cardsStored.length, 0);
});

const DAY = 24 * 3600 * 1000;

test('a failed republish keeps the posted record and marks the week instead', async () => {
  const w = world([pick('t3_a', 1), pick('t3_b', 2)], { updatable: true, threw: ['t3_a', 't3_b'] });
  const rec: WeekRecord = { outcome: 'posted', postId: 't3_up', count: 2, at: 5 };
  w.weeks.set(WK, rec);
  const r = await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(r.outcome, 'failed');
  assert.deepEqual(w.weeks.get(WK), rec);
  assert.ok(w.stale.has(WK));
  // The next scheduled run updates the same post: no duplicate, and the mark is cleared.
  const w2 = world([pick('t3_a', 1)], { updatable: true });
  w2.weeks.set(WK, rec);
  w2.stale.set(WK, 5);
  assert.equal((await runWeekly(w2.deps, { attempt: 1 })).outcome, 'posted');
  assert.equal(w2.submitted.length, 0);
  assert.equal(w2.updates.length, 1);
  assert.equal(w2.stale.size, 0);
});

test('a throw while updating a posted week keeps its record, so the next week does not roll its picks', async () => {
  const w = world([pick('t3_a', 1)], { updatable: true });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  w.deps.reddit.update = async () => {
    throw new Error('refused');
  };
  await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(w.weeks.get(WK)!.outcome, 'posted');
  assert.equal(w.weeks.get(WK)!.postId, 't3_up');
  // A run for the next week finds a posted week behind it.
  const next = '2026-12-07';
  assert.equal(await rollFailedWeeks(w.deps.store, next, NOW + 7 * DAY, () => {}), 0);
  assert.equal(w.picks.size, 1);
});

test('a test run that found no picks does not block picks added later that week', async () => {
  const w = world([pick('t3_a', 1)]);
  w.weeks.set(WK, { outcome: 'empty', at: 5 });
  assert.equal((await runWeekly(w.deps, { attempt: 1 })).outcome, 'posted');
  assert.equal(w.submitted.length, 1);
  const none = world([]);
  none.weeks.set(WK, { outcome: 'empty', at: 5 });
  assert.equal((await runWeekly(none.deps, { attempt: 1 })).outcome, 'empty');
  assert.equal(none.submitted.length, 0);
});

test('an empty week does not stop older failed weeks from rolling, and its own late picks roll too', async () => {
  const w = world([]);
  w.weeks.set('2026-11-23', { outcome: 'empty' });
  w.otherPicks.set('2026-11-23', new Map([['t3_late', pick('t3_late', 3)]]));
  w.weeks.set('2026-11-16', { outcome: 'failed', reason: 'x' });
  w.otherPicks.set('2026-11-16', new Map([['t3_old', pick('t3_old', 1)]]));
  await runWeekly(w.deps, { attempt: 1 });
  assert.deepEqual([...w.picks.keys()].sort(), ['t3_late', 't3_old']);
});

test('rolled picks fill the week oldest first up to the cap; the rest wait in their week', async () => {
  const w = world([pick('t3_here', 100)]);
  w.weeks.set('2026-11-23', { outcome: 'failed', reason: 'x' });
  w.otherPicks.set('2026-11-23', new Map([['t3_b', pick('t3_b', 20)], ['t3_c', pick('t3_c', 30)]]));
  w.weeks.set('2026-11-16', { outcome: 'failed', reason: 'x' });
  w.otherPicks.set('2026-11-16', new Map([['t3_a', pick('t3_a', 10)]]));
  const waiting = await rollFailedWeeks(w.deps.store, WK, NOW, () => {}, 3);
  assert.equal(waiting, 1);
  assert.deepEqual([...w.picks.keys()].sort(), ['t3_a', 't3_b', 't3_here']);
  assert.deepEqual([...w.otherPicks.get('2026-11-23')!.keys()], ['t3_c']);
  assert.equal(w.otherPicks.get('2026-11-16')!.size, 0);
});

test('a failed week still inside its retry window is left for its retry', async () => {
  const w = world([]);
  w.weeks.set('2026-11-23', { outcome: 'failed', reason: 'x', at: NOW - 60 * 1000 });
  w.otherPicks.set('2026-11-23', new Map([['t3_a', pick('t3_a', 1)]]));
  assert.equal(await rollFailedWeeks(w.deps.store, WK, NOW, () => {}), 0);
  assert.equal(w.picks.size, 0);
  assert.equal(await rollFailedWeeks(w.deps.store, WK, NOW + 70 * 60 * 1000, () => {}), 0);
  assert.equal(w.picks.size, 1);
});

test('republishStale updates each marked week in place and drops marks for weeks with no post up', async () => {
  const w = world([pick('t3_a', 1)], { updatable: true });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  w.stale.set(WK, 5);
  w.stale.set('2026-11-23', 5); // no record
  await republishStale(w.deps);
  assert.equal(w.updates.length, 1);
  assert.equal(w.submitted.length, 0);
  assert.equal(w.stale.size, 0);

  const gone = world([pick('t3_a', 1)], { updatable: true, exists: false });
  gone.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  gone.stale.set(WK, 5);
  await republishStale(gone.deps);
  assert.equal(gone.submitted.length, 0);
  assert.equal(gone.stale.size, 0);
});

test('a republish mark set while the run is going stays, so the edit it stands for still reaches the post', async () => {
  const w = world([pick('t3_a', 1, 'old')], { updatable: true });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  w.stale.set(WK, 5); // an older mark: this run clears it
  const getPicks = w.deps.store.getPicks;
  w.deps.store.getPicks = async (wk) => {
    const read = await getPicks(wk);
    // A mod edits after the run read the picks; the edit's republish finds the week busy and marks it.
    w.picks.set('t3_a', pick('t3_a', 1, 'new'));
    await w.deps.store.markStale!(wk);
    return read;
  };
  assert.equal((await runWeekly(w.deps, { attempt: 2, weekKey: WK })).outcome, 'posted');
  assert.ok(w.updates[0]!.body.includes('Mod note: old'));
  assert.ok(w.stale.has(WK));
  // The next run picks the edit up and clears the mark.
  w.deps.store.getPicks = getPicks;
  const next = world([...w.picks.values()], { updatable: true, now: NOW + 60 * 1000 });
  next.weeks.set(WK, w.weeks.get(WK)!);
  next.stale.set(WK, w.stale.get(WK)!);
  assert.equal((await runWeekly(next.deps, { attempt: 1 })).outcome, 'posted');
  assert.ok(next.updates[0]!.body.includes('Mod note: new'));
  assert.equal(next.stale.size, 0);
});

test('when the cards cannot be stored after a good update, the week stays marked', async () => {
  const w = world([pick('t3_a', 1)], {
    updatable: true,
    setCards: async () => {
      throw new Error('redis');
    },
  });
  w.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  w.stale.set(WK, 5);
  await runWeekly(w.deps, { attempt: 2, weekKey: WK });
  assert.equal(w.updates.length, 1);
  assert.ok(w.stale.has(WK));
  // Not marked before: the failed save marks it.
  const fresh = world([pick('t3_a', 1)], {
    updatable: true,
    setCards: async () => {
      throw new Error('redis');
    },
  });
  fresh.weeks.set(WK, { outcome: 'posted', postId: 't3_up', count: 1, at: 5 });
  await runWeekly(fresh.deps, { attempt: 2, weekKey: WK });
  assert.ok(fresh.stale.has(WK));
});

test('a new post whose cards could not be stored is marked for republish', async () => {
  const w = world([pick('t3_a', 1)], {
    updatable: true,
    setCards: async () => {
      throw new Error('redis');
    },
  });
  assert.equal((await runWeekly(w.deps, { attempt: 1 })).outcome, 'posted');
  assert.ok(w.stale.has(WK));
});

test('leftovers behind a posted week keep rolling into later weeks', async () => {
  const w = world([]);
  w.weeks.set('2026-11-23', { outcome: 'posted', postId: 't3_p', count: 3, at: 5 });
  w.otherPicks.set('2026-11-23', new Map([['t3_posted', pick('t3_posted', 50)]]));
  w.weeks.set('2026-11-16', { outcome: 'failed', reason: 'x' });
  w.otherPicks.set('2026-11-16', new Map([['t3_a', pick('t3_a', 10)], ['t3_b', pick('t3_b', 20)]]));
  assert.equal(await rollFailedWeeks(w.deps.store, WK, NOW, () => {}, 1), 1);
  assert.deepEqual([...w.picks.keys()], ['t3_a']);
  assert.deepEqual([...w.otherPicks.get('2026-11-16')!.keys()], ['t3_b']);
  // The posted week's own picks stay where they are.
  assert.deepEqual([...w.otherPicks.get('2026-11-23')!.keys()], ['t3_posted']);
});

test('the roll-over walk goes back at most 8 weeks', async () => {
  const w = world([]);
  let wk = WK;
  const back: string[] = [];
  for (let i = 0; i < 10; i++) {
    const d = new Date(Date.parse(wk + 'T00:00:00Z') - 7 * DAY).toISOString().slice(0, 10);
    back.push(d);
    wk = d;
  }
  for (const k of back) w.weeks.set(k, { outcome: 'posted', postId: 't3_' + k, count: 1, at: 5 });
  w.weeks.set(back[7]!, { outcome: 'failed', reason: 'x' });
  w.otherPicks.set(back[7]!, new Map([['t3_eight', pick('t3_eight', 1)]]));
  w.weeks.set(back[8]!, { outcome: 'failed', reason: 'x' });
  w.otherPicks.set(back[8]!, new Map([['t3_nine', pick('t3_nine', 2)]]));
  let reads = 0;
  const getWeek = w.deps.store.getWeek;
  w.deps.store.getWeek = async (k) => (reads++, getWeek(k));
  await rollFailedWeeks(w.deps.store, WK, NOW, () => {});
  assert.deepEqual([...w.picks.keys()], ['t3_eight']);
  assert.equal(reads, 8);
});

test('countWaiting counts picks in earlier unposted weeks and moves nothing', async () => {
  const w = world([pick('t3_here', 100), pick('t3_dup', 5)]);
  w.weeks.set('2026-11-23', { outcome: 'posted', postId: 't3_p', count: 1, at: 5 });
  w.otherPicks.set('2026-11-23', new Map([['t3_posted', pick('t3_posted', 50)]]));
  w.weeks.set('2026-11-16', { outcome: 'failed', reason: 'x' });
  w.otherPicks.set('2026-11-16', new Map([['t3_a', pick('t3_a', 10)], ['t3_dup', pick('t3_dup', 5)]]));
  w.weeks.set('2026-11-09', { outcome: 'empty' });
  w.otherPicks.set('2026-11-09', new Map([['t3_b', pick('t3_b', 3)]]));
  const writes: string[] = [];
  w.deps.store.putPicks = async (wk) => void writes.push(wk);
  w.deps.store.delPicks = async (wk) => void writes.push(wk);
  assert.equal(await countWaiting(w.deps.store, WK, NOW, () => {}), 2);
  assert.deepEqual(writes, []);
  assert.equal(w.otherPicks.get('2026-11-16')!.size, 2);
  assert.equal(await countWaiting(world([]).deps.store, WK, NOW, () => {}), 0);
});
