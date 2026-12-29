import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import type { UiResponse } from '@devvit/web/shared';
import * as reddit from '../adapters/reddit.ts';
import * as store from '../adapters/store.ts';
import {
  MSG,
  addedToast,
  alreadyPickedToast,
  checkNote,
  droppedToast,
  editPickForm,
  noPermission,
  noteTooLong,
  parseDropValue,
  pickForm,
  tookOutToast,
} from '../core/forms.ts';
import type { FormSpec } from '../core/forms.ts';
import { MAX_PICKS } from '../core/config.ts';
import { applyEdit, republished } from '../core/edit.ts';
import type { EditDeps } from '../core/edit.ts';
import { defaultShowName } from '../core/names.ts';
import { findPick, placeOf } from '../core/find.ts';
import { canEdit, canEditAll } from '../core/perms.ts';
import { addPickIfRoom, countLivePicks } from '../core/picks.ts';
import { runAtForWeek } from '../core/week.ts';
import { isPostedRecord, openWeek, postNowWeek, republishStale, runWeekly } from '../core/weekly.ts';
import { buildDeps } from './scheduler.ts';
import { readSettings } from './settings.ts';

export function toast(text: string, appearance: 'neutral' | 'success' = 'neutral'): UiResponse {
  return { showToast: { text, appearance } };
}

export function showForm(spec: FormSpec, message?: string): UiResponse {
  const response: UiResponse = { showForm: spec as unknown as NonNullable<UiResponse['showForm']> };
  if (message) response.showToast = { text: message, appearance: 'neutral' };
  return response;
}

/** Store, Reddit and republish wiring for applyEdit, shared by every form that changes a pick. */
function editDeps(): EditDeps {
  return {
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
      const deps = buildDeps();
      // Without the in-place update the run would post a second copy, so do nothing then.
      if (!deps.reddit.update || !deps.reddit.exists) return false;
      const r = await runWeekly(deps, { attempt: 2, weekKey });
      return republished(r.outcome);
    },
  };
}

/** The picks a mod would see in the week form: removed and deleted ones don't count. */
const countLive = (wk: string) => countLivePicks(() => store.getPicks(wk), reddit.resolve);

/** Why this mod can't use Post now, or null when they can. Asked when the form opens and again when it is sent. */
export async function postNowRefusal(username: string, weekKey: string): Promise<string | null> {
  if (!(await reddit.isMod(username))) return MSG.onlyMods;
  if (!canEditAll(await reddit.modPerms(username))) return MSG.postNowPerms;
  const record = await store.getWeek(weekKey);
  // A post a mod deleted on Reddit can be put up again.
  if (isPostedRecord(record) && (await reddit.exists(record.postId))) return MSG.postNowUp;
  return null;
}

const app = new Hono();

app.post('/pick-submit', async (c) => {
  try {
    const body = await c.req.json<{ note?: string; showName?: boolean }>();
    const userId = context.userId;
    const pending = userId ? await store.getPending(userId) : null;
    if (!userId || !pending) return c.json<UiResponse>(toast(MSG.timedOut));
    const username = await reddit.currentUsername();
    if (!(await reddit.isMod(username))) return c.json<UiResponse>(toast(MSG.onlyMods));
    // A new pick joins the week that is open now, not the one open when the form was: a run may
    // have posted that week in between.
    const id = pending.id;
    const wk = await openWeek(store.getWeek, Date.now());

    const settings = await readSettings();
    const mode = settings.pickerNames ?? 'choose-hidden';
    const showName = mode === 'never' ? false : typeof body.showName === 'boolean' ? body.showName : defaultShowName(mode);
    const { note, tooLong } = checkNote(body.note);
    const { item } = await reddit.resolve(id);
    if (!item) return c.json<UiResponse>(toast(MSG.removedWhileOpen));
    if (tooLong) {
      await store.setPending(userId, wk, id);
      return c.json<UiResponse>(
        showForm(
          pickForm(item, { runAt: runAtForWeek(wk), count: await countLive(wk) }, note, { mode, showName }, settings.postMondays === false),
          noteTooLong(note.length),
        ),
      );
    }

    // Another mod may have picked it into a week that posted while this form was open.
    const earlier = await findPick(store, wk, id);
    const result = earlier ? 'exists' : await addPickIfRoom(
      {
        addIfAbsent: (p) => store.addPickIfAbsent(wk, p),
        count: () => countLivePicks(() => store.getPicks(wk), reddit.resolve),
        del: (ids) => store.delPicks(wk, ids),
      },
      { id, postId: item.postId, note, by: username, at: Date.now(), showName },
      MAX_PICKS,
    );
    await store.delPending(userId);
    if (result === 'full') return c.json<UiResponse>(toast(MSG.full));
    const count = await countLive(wk);
    if (result === 'exists') {
      // Another mod, or this mod's own first tap, got there while the form was open.
      const existing = earlier?.pick ?? (await store.getPick(wk, id));
      if (!existing) return c.json<UiResponse>(toast(MSG.failed));
      const mayEdit = canEdit({ username, pickBy: existing.by, isMod: true, perms: await reddit.modPerms(username) });
      const { text, ok } = alreadyPickedToast({ existing, username, canEdit: mayEdit, note, count });
      return c.json<UiResponse>(toast(text, ok ? 'success' : 'neutral'));
    }
    return c.json<UiResponse>(toast(addedToast(count), 'success'));
  } catch (e) {
    console.error(`pick-submit failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.failed));
  }
});

app.post('/edit-submit', async (c) => {
  try {
    const body = await c.req.json<{ note?: string; drop?: boolean; showName?: boolean }>();
    const userId = context.userId;
    const pending = userId ? await store.getPending(userId) : null;
    if (!userId || !pending) return c.json<UiResponse>(toast(MSG.timedOut));
    const { wk, id } = pending;
    const pick = await store.getPick(wk, id);
    if (!pick) {
      await store.delPending(userId);
      return c.json<UiResponse>(toast(MSG.notInPicks));
    }

    const username = await reddit.currentUsername();
    const isMod = await reddit.isMod(username);
    if (!isMod) return c.json<UiResponse>(toast(MSG.onlyMods));
    const perms = await reddit.modPerms(username);
    const mode = (await readSettings()).pickerNames ?? 'choose-hidden';
    const drop = body.drop === true;
    const wasStale = await store.isStale(wk);
    const note = typeof body.note === 'string' ? body.note : '';
    const showName = mode === 'never' ? undefined : typeof body.showName === 'boolean' ? body.showName : undefined;

    const result = await applyEdit(
      editDeps(),
      { weekKey: wk, pickId: id, username, perms, isMod, note, showName, drop, now: Date.now() },
    );

    if (result === 'tooLong') {
      const { item } = await reddit.resolve(id);
      if (!item) return c.json<UiResponse>(toast(MSG.removedWhileEditing));
      await store.setPending(userId, wk, id);
      const n = checkNote(note).note.length;
      const open = await openWeek(store.getWeek, Date.now());
      const record = await store.getWeek(wk);
      return c.json<UiResponse>(
        showForm(
          editPickForm(item, pick, placeOf({ wk, pick, record }, open, await countLive(open)), checkNote(note).note, {
            mode, editor: username, showName,
          }),
          noteTooLong(n),
        ),
      );
    }
    await store.delPending(userId);
    if (result === 'forbidden') return c.json<UiResponse>(toast(noPermission(pick.by)));
    if (result === 'missing') return c.json<UiResponse>(toast(MSG.notInPicks));
    if (result === 'pending') return c.json<UiResponse>(toast(MSG.notPublished));
    if (result === 'removed') return c.json<UiResponse>(toast(droppedToast(await countLive(wk), isPostedRecord(await store.getWeek(wk))), 'success'));
    const changed = checkNote(note).note !== pick.note || (showName !== undefined && showName !== pick.showName);
    if (changed) return c.json<UiResponse>(toast(MSG.noteUpdated, 'success'));
    // Nothing changed on a week marked for republish: the save was the retry, and it went through.
    return c.json<UiResponse>(wasStale ? toast(MSG.pickSaved, 'success') : toast(MSG.noChanges));
  } catch (e) {
    console.error(`edit-submit failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.failed));
  }
});

app.post('/week-submit', async (c) => {
  try {
    const body = await c.req.json<{ dropIds?: unknown }>();
    const thisWeek = await openWeek(store.getWeek, Date.now());
    const drops = (Array.isArray(body.dropIds) ? body.dropIds : [])
      .map((x) => parseDropValue(x, thisWeek))
      .filter((x) => x !== null);
    const username = await reddit.currentUsername();
    if (!(await reddit.isMod(username))) return c.json<UiResponse>(toast(MSG.onlyMods));
    let message: string = MSG.noChanges;
    let good = false;
    if (drops.length) {
      // Each drop goes through the same permission check and comment clean-up as a single edit.
      const perms = await reddit.modPerms(username);
      let out = 0;
      let gone = 0;
      let refused = 0;
      // A week whose post is up is updated once, after every drop, not once per drop.
      const posted = new Set<string>();
      const deps: EditDeps = { ...editDeps(), republish: async (wk) => (posted.add(wk), true) };
      for (const { weekKey, id: pickId } of drops) {
        const r = await applyEdit(deps, {
          weekKey, pickId, username, perms, isMod: true, note: '', drop: true, now: Date.now(),
        });
        if (r === 'removed') out++;
        else if (r === 'forbidden') refused++;
        else gone++;
      }
      for (const wk of posted) {
        if (!(await editDeps().republish(wk))) await store.markStale(wk);
      }
      const wk = drops[0]!.weekKey;
      message = tookOutToast({ out, gone, refused, left: await countLive(wk), posted: isPostedRecord(await store.getWeek(wk)) });
      good = out > 0 && refused === 0;
    }
    return c.json<UiResponse>(toast(message, good ? 'success' : 'neutral'));
  } catch (e) {
    console.error(`week-submit failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.weekFailed));
  }
});

app.post('/post-now-submit', async (c) => {
  const since = Date.now();
  try {
    const weekKey = await postNowWeek(store, since);
    const refusal = await postNowRefusal(await reddit.currentUsername(), weekKey);
    if (refusal) return c.json<UiResponse>(toast(refusal));
    const { outcome } = await runWeekly(buildDeps(), { attempt: 2, force: true, weekKey, since });
    // An edit or a pick saved while the post was going up.
    await republishStale(buildDeps(), since);
    if (outcome === 'posted') return c.json<UiResponse>(toast(MSG.posted, 'success'));
    const text = { unpinned: MSG.postedUnpinned, empty: MSG.postNowEmpty, busy: MSG.postNowBusy, off: MSG.postNowFailed, failed: MSG.postNowFailed }[outcome];
    return c.json<UiResponse>(toast(text));
  } catch (e) {
    console.error(`post-now-submit failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<UiResponse>(toast(MSG.postNowFailed));
  }
});

export default app;
