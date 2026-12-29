import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import type { MenuItemRequest, UiResponse } from '@devvit/web/shared';
import * as reddit from '../adapters/reddit.ts';
import * as store from '../adapters/store.ts';
import { pickKey } from '../core/ai.ts';
import { MAX_PICKS } from '../core/config.ts';
import type { Pick, PickWithItem } from '../core/config.ts';
import { findPick, placeOf } from '../core/find.ts';
import { countLivePicks } from '../core/picks.ts';
import { MSG, editPickForm, noPermission, pickForm, postNowForm, weekForm } from '../core/forms.ts';
import { canEdit } from '../core/perms.ts';
import { renderTitle } from '../core/render.ts';
import { dayOf, lastRunAt, runAtForWeek, weekKeyForRun } from '../core/week.ts';
import { DEFAULT_TITLE, countWaiting, openWeek, picksForPost, postNowWeek } from '../core/weekly.ts';
import { postNowRefusal, showForm, toast } from './forms.ts';
import { readSettings } from './settings.ts';

const countLive = (wk: string) => countLivePicks(() => store.getPicks(wk), reddit.resolve);

/** The picks whose post or comment is still up. Throws when Reddit answered for none of them. */
async function livePicks(picks: Pick[]): Promise<PickWithItem[]> {
  const resolved = await Promise.all(picks.map((p) => reddit.resolve(p.id)));
  if (picks.length && resolved.every((r) => r.threw)) throw new Error('Reddit did not answer');
  return picks.flatMap((pick, i) => (resolved[i]!.item ? [{ pick, item: resolved[i]!.item! }] : []));
}

const app = new Hono();

app.post('/pick', async (c) => {
  try {
    const { targetId } = await c.req.json<MenuItemRequest>();
    const userId = context.userId;
    if (!userId) throw new Error('no user');
    const username = await reddit.currentUsername();
    if (!(await reddit.isMod(username))) return c.json<UiResponse>(toast(MSG.onlyMods));

    // 1. Is it still alive?
    const { item } = await reddit.resolve(targetId);
    if (!item) return c.json<UiResponse>(toast(MSG.removedAtOpen));

    // 2. The app's own picks post.
    const last = await store.getLast();
    if (last && targetId === last.postId) return c.json<UiResponse>(toast(MSG.ownPost));

    // 3. Remember what this mod's form is about.
    const open = await openWeek(store.getWeek, Date.now());
    const existing = await findPick(store, open, targetId);
    await store.setPending(userId, existing?.wk ?? open, targetId);
    const settings = await readSettings();
    const mode = settings.pickerNames ?? 'choose-hidden';

    const count = await countLive(open);

    // 4. Already picked, this week or in an earlier one: edit form, if this mod may change it.
    if (existing) {
      const perms = await reddit.modPerms(username);
      if (!canEdit({ username, pickBy: existing.pick.by, isMod: true, perms })) {
        await store.delPending(userId);
        return c.json<UiResponse>(toast(noPermission(existing.pick.by)));
      }
      return c.json<UiResponse>(showForm(editPickForm(item, existing.pick, placeOf(existing, open, count), existing.pick.note, { mode, editor: username })));
    }

    // 5. Full.
    if (count >= MAX_PICKS) return c.json<UiResponse>(toast(MSG.full));

    // 6. Ask for a note.
    return c.json<UiResponse>(showForm(pickForm(item, { runAt: runAtForWeek(open), count }, '', { mode }, settings.postMondays === false)));
  } catch (e) {
    console.error(`menu pick failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.menuFailed));
  }
});

app.post('/week', async (c) => {
  try {
    const username = await reddit.currentUsername();
    if (!(await reddit.isMod(username))) return c.json<UiResponse>(toast(MSG.onlyMods));
    const now = Date.now();
    // Picks of weeks that never posted wait in their week; only the weekly run moves them, under its claim.
    const weekKey = await openWeek(store.getWeek, now);
    const waiting = await countWaiting(store, weekKey, now, (m) => console.error(m));
    const live = await livePicks(await store.getPicks(weekKey));
    const perms = await reddit.modPerms(username);
    const canDrop = (by: string) => canEdit({ username, pickBy: by, isMod: true, perms });
    const settings = await readSettings();
    const lastWeek = await store.getWeek(weekKeyForRun(lastRunAt(now)));
    const spec = weekForm({
      now,
      weekKey,
      live,
      aiOn: settings.aiSummaries && pickKey(settings.geminiKey) !== '',
      intro: settings.intro,
      reminders: settings.reminders,
      subredditName: context.subredditName,
      creditAuthors: settings.creditAuthors,
      lastWeek,
      waiting,
      canDrop,
      pickerNames: settings.pickerNames,
      postingOff: settings.postMondays === false,
    });
    return c.json<UiResponse>(showForm(spec));
  } catch (e) {
    console.error(`menu week failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.menuFailed));
  }
});

app.post('/post-now', async (c) => {
  try {
    const username = await reddit.currentUsername();
    const now = Date.now();
    const weekKey = await postNowWeek(store, now);
    const refusal = await postNowRefusal(username, weekKey);
    if (refusal) return c.json<UiResponse>(toast(refusal));
    const live = await livePicks(await picksForPost(store, weekKey, now));
    if (live.length === 0) return c.json<UiResponse>(toast(MSG.postNowEmpty));
    const settings = await readSettings();
    const through = dayOf(now);
    const pin = await reddit.pinPlan(await store.getLast(), settings.pinSlot ?? 2).catch(() => null);
    return c.json<UiResponse>(
      showForm(
        postNowForm({
          weekKey,
          through,
          live,
          title: renderTitle(settings.postTitle.trim() ? settings.postTitle : DEFAULT_TITLE, weekKey, through),
          pin,
          comments: settings.pickComments !== false,
          aiOn: settings.aiSummaries && pickKey(settings.geminiKey) !== '',
          intro: settings.intro,
          reminders: settings.reminders,
          subredditName: context.subredditName,
          creditAuthors: settings.creditAuthors,
          pickerNames: settings.pickerNames,
        }),
      ),
    );
  } catch (e) {
    console.error(`menu post-now failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.menuFailed));
  }
});

export default app;
