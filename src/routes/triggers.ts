import { Hono } from 'hono';
import * as store from '../adapters/store.ts';
import { WEEKS_KEPT } from '../core/config.ts';
import { forgetDeleted } from '../core/deleted.ts';
import type { Deleted } from '../core/deleted.ts';
import { republished } from '../core/edit.ts';
import { recentWeeks } from '../core/week.ts';
import { runWeekly } from '../core/weekly.ts';
import { buildDeps } from './scheduler.ts';

/** Reddit's rules: what a person deletes leaves the app too, whichever week it was picked in. */
async function forget(gone: Deleted): Promise<void> {
  if ('postId' in gone) {
    // The app's own weekly post: its stored cards go with it. Marked, so they come back if a mod restores it.
    const cards = await store.getCards(gone.postId);
    if (cards) {
      await store.delCards(gone.postId);
      await store.markStale(cards.weekKey);
      return;
    }
  }
  await forgetDeleted(
    {
      store,
      refresh: async (weekKey) =>
        republished((await runWeekly(buildDeps(), { attempt: 2, weekKey, refresh: true })).outcome),
    },
    recentWeeks(Date.now(), WEEKS_KEPT),
    gone,
  );
}

const app = new Hono();

app.post('/post-delete', async (c) => {
  try {
    const { postId } = await c.req.json<{ postId?: string }>();
    if (typeof postId === 'string' && postId) await forget({ postId });
  } catch (e) {
    console.error(`post-delete failed: ${e instanceof Error ? e.name : 'Error'}`);
  }
  return c.json({ status: 'ok' });
});

app.post('/comment-delete', async (c) => {
  try {
    const { commentId } = await c.req.json<{ commentId?: string }>();
    if (typeof commentId === 'string' && commentId) await forget({ commentId });
  } catch (e) {
    console.error(`comment-delete failed: ${e instanceof Error ? e.name : 'Error'}`);
  }
  return c.json({ status: 'ok' });
});

export default app;
