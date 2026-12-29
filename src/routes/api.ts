import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import * as reddit from '../adapters/reddit.ts';
import * as store from '../adapters/store.ts';
import { cardsReply } from '../core/cardsApi.ts';
import { applyEdit, republished } from '../core/edit.ts';
import { buildMe, parseEditBody } from '../core/me.ts';
import { runWeekly } from '../core/weekly.ts';
import { buildDeps } from './scheduler.ts';
import { readSettings } from './settings.ts';

const app = new Hono();

/**
 * Whether the viewer is on the team, for what the page shows. Every signed-in reader asks, so the list is
 * kept for five minutes. Saving an edit always asks Reddit itself (reddit.isMod).
 */
async function viewerIsMod(username: string): Promise<boolean> {
  if (!username || username === 'unknown') return false;
  let names = await store.getMods();
  if (!names) {
    names = await reddit.modNames();
    await store.setMods(names);
  }
  return names.includes(username.toLowerCase());
}

app.get('/cards', async (c) => {
  const r = await cardsReply(context.postId, store.getCards, (l) => console.error(l), {
    isMod: async () => viewerIsMod(await reddit.currentUsername()),
    byFor: async (wk) => Object.fromEntries((await store.getPicks(wk)).map((p) => [p.id, p.by])),
  });
  return c.json(r.body, r.status);
});

app.get('/me', async (c) => {
  try {
    const username = await reddit.currentUsername();
    if (!(await viewerIsMod(username))) return c.json(buildMe({ isMod: false, username, perms: [], picks: [] }));
    const stored = context.postId ? await store.getCards(context.postId) : null;
    const data = stored?.weekKey ? stored : null; // posts made before 12/24 have no week, so no Edit
    const [perms, picks, settings, stale] = await Promise.all([
      reddit.modPerms(username),
      data ? store.getPicks(data.weekKey) : Promise.resolve([]),
      readSettings(),
      data ? store.isStale(data.weekKey) : Promise.resolve(false),
    ]);
    const showNameAllowed = (settings.pickerNames ?? 'choose-hidden') !== 'never';
    return c.json(buildMe({ isMod: true, username, perms, picks, showNameAllowed, stale }));
  } catch (e) {
    console.error(`me failed: ${e instanceof Error ? `${e.name}: ${e.message.slice(0, 80)}` : 'Error'}`);
    return c.json({ error: 'unavailable' }, 500);
  }
});

app.post('/picks/edit', async (c) => {
  try {
    const body = parseEditBody(await c.req.json().catch(() => null));
    if (!body) return c.json({ error: 'bad request' }, 400);
    const username = await reddit.currentUsername();
    if (!(await reddit.isMod(username))) return c.json({ error: 'forbidden' }, 403);
    const data = context.postId ? await store.getCards(context.postId) : null;
    if (!data?.weekKey) return c.json({ result: 'missing' }, 404);
    const wk = data.weekKey;
    const perms = await reddit.modPerms(username);
    const never = (await readSettings()).pickerNames === 'never';
    const result = await applyEdit(
      {
        store: {
          getPick: store.getPick,
          patchPick: store.patchPick,
          delPicks: store.delPicks,
          getWeek: store.getWeek,
          isStale: store.isStale,
          markStale: store.markStale,
        },
        reddit: { deleteComment: reddit.deleteComment },
        republish: async (weekKey) => {
          const r = await runWeekly(buildDeps(), { attempt: 2, weekKey });
          return republished(r.outcome);
        },
      },
      {
        weekKey: wk,
        pickId: body.pickId,
        username,
        perms,
        isMod: true, // checked above
        note: body.note,
        showName: never ? undefined : body.showName,
        drop: body.drop,
        now: Date.now(),
      },
    );
    if (result === 'forbidden') return c.json({ result }, 403);
    if (result === 'missing') return c.json({ result }, 404);
    if (result === 'tooLong') return c.json({ result }, 400);
    if (result === 'pending') return c.json({ result }, 202);
    return c.json({ result });
  } catch (e) {
    console.error(`picks/edit failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json({ error: 'failed' }, 500);
  }
});

export default app;
