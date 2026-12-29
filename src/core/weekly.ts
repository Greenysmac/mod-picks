import { MAX_PICKS, RETRY_DELAY_MS, RUN_BUDGET_MS, WEEKS_KEPT } from './config.ts';
import type { Item, Pick } from './config.ts';
import type { WeekRecord } from './forms.ts';
import { normalizeModel, pickKey } from './ai.ts';
import { buildCards } from './cards.ts';
import { pickedCommentText } from './comment.ts';
import type { PickerNames } from './names.ts';
import type { CardsData } from './cards.ts';
import { renderBody, renderTitle } from './render.ts';
import type { RenderItem } from './render.ts';
import { cut, oneLine } from './text.ts';
import type { PinSlot } from './sticky.ts';
import { dayOf, lastRunAt, nextRunAt, nextWeekKey, pickWeek, prevWeekKey, recentWeeks, runAtForWeek, weekKeyForRun } from './week.ts';

export type LastPost = { postId: string; slot: number | null };
export type Resolved = { item: Item | null; threw: boolean };

export type WeeklySettings = {
  postTitle: string;
  intro: string;
  reminders: string;
  aiSummaries: boolean;
  geminiKey: string;
  geminiModel: unknown;
  /** True: authors print as u/name (Reddit notifies them). Default off. */
  creditAuthors?: boolean;
  /** Team setting `pickerNames`. Default 'choose-hidden'. */
  pickerNames?: PickerNames;
  /** Team setting `pickComments`. Default on. */
  pickComments?: boolean;
  /** Team setting `pinSlot`: the spot taken when last week's post is not pinned. Default 2. */
  pinSlot?: PinSlot;
  /** Team setting `postMondays`. Default on. Off: only a mod's Post now puts up a post; picks wait. */
  postMondays?: boolean;
};

export type WeeklyDeps = {
  now: () => number;
  subredditName: string;
  store: {
    getPicks: (weekKey: string) => Promise<Pick[]>;
    putPicks: (weekKey: string, picks: Pick[]) => Promise<void>;
    /** Changes some fields of a stored pick in one step. False when the pick is gone. */
    patchPick?: (weekKey: string, id: string, fields: Partial<Pick>) => Promise<boolean>;
    delPicks: (weekKey: string, ids: string[]) => Promise<void>;
    /** True when this run now holds the week. False when another run holds it. Expires on its own. */
    claimWeek: (weekKey: string) => Promise<boolean>;
    releaseWeek: (weekKey: string) => Promise<void>;
    getWeek: (weekKey: string) => Promise<WeekRecord | null>;
    setWeek: (weekKey: string, record: WeekRecord) => Promise<void>;
    getLast: () => Promise<LastPost | null>;
    setLast: (last: LastPost) => Promise<void>;
    /** Saves the card data the web view reads for this post. */
    setCards: (postId: string, data: CardsData) => Promise<void>;
    /** The "needs republish" marker: set when a published week could not be updated. Stores when it was set. */
    isStale?: (weekKey: string) => Promise<boolean>;
    markStale?: (weekKey: string) => Promise<void>;
    /** Clears the mark only if it was set before `before`, so a mark set during the run stays. */
    clearStale?: (weekKey: string, before: number) => Promise<void>;
    staleWeeks?: () => Promise<string[]>;
  };
  reddit: {
    resolve: (id: string) => Promise<Resolved>;
    submit: (title: string, body: string, cards: CardsData) => Promise<string>;
    distinguish: (postId: string) => Promise<void>;
    /** Updates the week's post in place: card data, text fallback and post data. Never re-pins. */
    update?: (postId: string, title: string, body: string, cards: CardsData) => Promise<void>;
    /** True while the post is still there (not deleted or removed). */
    exists?: (postId: string) => Promise<boolean>;
    /** Leaves the distinguished comment on a picked post or comment. Returns the comment id. */
    commentOnPick?: (item: Item, text: string) => Promise<string>;
    deleteComment?: (commentId: string) => Promise<void>;
    /** Pins by the rules in sticky.ts. Returns the slot, or null (or throws) when the post is not pinned. */
    pin: (args: { postId: string; last: LastPost | null; preferred: PinSlot }) => Promise<number | null>;
  };
  ai: {
    summarize: (items: Item[], key: string, model: string) => Promise<Map<string, string>>;
  };
  settings: () => Promise<WeeklySettings>;
  /** `updateOnly` books a run that only finishes posts already up, and never puts up a new one. */
  scheduleRetry: (job: { id: string; runAt: number; updateOnly?: boolean }) => Promise<void>;
  log?: (message: string) => void;
};

export type WeeklyResult = { outcome: 'posted' | 'unpinned' | 'empty' | 'failed' | 'busy' | 'off'; reason?: string };

/** A failed week this recent may still have its retry coming, so its picks are not rolled yet. */
const RETRY_WINDOW_MS = RETRY_DELAY_MS + 5 * 60 * 1000;
const EARLY_ALLOWANCE_MS = 5 * 60 * 1000;
const MAX_ROLL_WEEKS = 8;
/** A week with no record this long after its run was due was never run (or the run was cut off). */
const MISSED_RUN_MS = RETRY_DELAY_MS + 30 * 60 * 1000;
/** A failed run this recent may still be going, so even Post now leaves its picks alone. */
const RUNNING_MS = 2 * 60 * 1000;
/** Comments on picks go out with the post, or up to this long after its Monday. */
const COMMENT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
export const DEFAULT_TITLE = 'Mod picks ({week})';

function errName(e: unknown): string {
  return e instanceof Error ? e.name : 'Error';
}

/** True when the record names a post that went up. */
export function isPostedRecord(r: WeekRecord | null | undefined): r is WeekRecord & { postId: string } {
  return !!r?.postId && (r.outcome === 'posted' || r.outcome === 'unpinned');
}

/**
 * The week a new pick joins: the current one, or the next once the current week's post is up (a mod
 * pressed Post now before Monday).
 */
export async function openWeek(getWeek: (wk: string) => Promise<WeekRecord | null>, now: number): Promise<string> {
  const wk = pickWeek(now);
  return isPostedRecord(await getWeek(wk)) ? nextWeekKey(wk) : wk;
}

/**
 * The week Post now posts. Normally the current one, ahead of its Monday. When Monday's post never went
 * out (Reddit refused it, or Monday posts are off) it is that week, on the same day or while nothing new
 * is picked: the post gets the right dates, and next Monday's post still goes out.
 */
export async function postNowWeek(
  store: { getWeek: (wk: string) => Promise<WeekRecord | null>; getPicks: (wk: string) => Promise<Pick[]> },
  now: number,
): Promise<string> {
  const current = pickWeek(now);
  const due = prevWeekKey(current);
  if (isPostedRecord(await store.getWeek(due)) || (await store.getPicks(due)).length === 0) return current;
  const sameDay = now - lastRunAt(now) < 24 * 60 * 60 * 1000;
  return sameDay || (await store.getPicks(current)).length === 0 ? due : current;
}

/**
 * Builds and posts the picks post. Never throws. `force` with a week is a mod's Post now (postNowWeek),
 * which works with Monday posting on or off. `refresh` only brings a post that is already up in
 * line with what is on Reddit now: no new post, no AI call, no new comments. `since` is when the request
 * began, if this is not its first run.
 */
export async function runWeekly(
  deps: WeeklyDeps,
  opts: { attempt: number; force?: boolean; weekKey?: string; refresh?: boolean; since?: number },
): Promise<WeeklyResult> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const now = deps.now();
  // Post now is for the upcoming scheduled post; a scheduled run is for the one that just came due.
  const runAt = opts.force ? nextRunAt(now) : lastRunAt(now + EARLY_ALLOWANCE_MS);
  // A republish names its week; it is always allowed to update a week that is already up.
  const wk = opts.weekKey ?? weekKeyForRun(runAt);
  const force = opts.force === true || opts.weekKey !== undefined;

  let existing: WeekRecord | null = null;
  const fail = async (reason: string): Promise<WeeklyResult> => {
    if (isPostedRecord(existing)) {
      // The week's post is up: keep its record, so no run posts it twice or rolls its picks
      // forward. Mark it so the next edit, test run or scheduled run updates it.
      await markStale(deps, wk, log);
    } else {
      try {
        await deps.store.setWeek(wk, { outcome: 'failed', reason, at: now });
      } catch (e) {
        log(`weekly: could not record failure (${errName(e)})`);
      }
    }
    if (opts.attempt === 1) {
      try {
        await deps.scheduleRetry({ id: 'retry-' + wk, runAt: now + RETRY_DELAY_MS });
      } catch (e) {
        log(`weekly: could not schedule retry (${errName(e)})`);
      }
    }
    return { outcome: 'failed', reason };
  };

  let claimed = false;
  try {
    // 0. One run per week at a time. A second handler stops here.
    claimed = await deps.store.claimWeek(wk);
    if (!claimed) return { outcome: 'busy' };

    // 1. Already done for this week? (Read after the claim, so an earlier run's record is seen.)
    existing = await deps.store.getWeek(wk);
    if (existing && !force) {
      if (existing.outcome === 'posted' || existing.outcome === 'unpinned') {
        // Posted already. A week marked for republish is updated in place instead.
        const stale = await (deps.store.isStale?.(wk) ?? Promise.resolve(false)).catch(() => false);
        if (!stale) return { outcome: existing.outcome };
      } else if (existing.outcome === 'empty') {
        // An earlier run found nothing; picks added since then still go out.
        if ((await deps.store.getPicks(wk)).length === 0) return { outcome: 'empty' };
      }
    }

    // The team switched posting off: leave the picks where they are and write that down, so they join
    // the first post after it is back on. A post already up can still be updated (weekKey).
    const settings = await deps.settings();
    const postingOff = settings.postMondays === false;
    if (postingOff && !opts.force && opts.weekKey === undefined && !isPostedRecord(existing)) {
      await deps.store.setWeek(wk, { outcome: 'off', at: now });
      return { outcome: 'off' };
    }

    // 2. Load and resolve the picks. Picks of earlier weeks that failed and never posted roll into this one.
    if (opts.force || (opts.weekKey === undefined && !postingOff)) {
      await rollFailedWeeks(deps.store, wk, now, log, MAX_PICKS, opts.force);
    }
    // A republish mark set from here on is for an edit this run may not see, so the run keeps it.
    const readAt = deps.now();
    const picks = (await deps.store.getPicks(wk)).slice().sort((a, b) => a.at - b.at);
    const resolved = await Promise.all(
      picks.map(async (p): Promise<Resolved> => {
        try {
          return await deps.reddit.resolve(p.id);
        } catch {
          return { item: null, threw: true };
        }
      }),
    );
    if (picks.length > 0 && resolved.every((r) => r.threw)) return await fail("Reddit didn't answer");

    // 3. Drop the dead ones. Nothing live: record an empty week.
    const deadIds = picks.filter((_, i) => resolved[i]!.item === null && !resolved[i]!.threw).map((p) => p.id);
    if (deadIds.length) await deps.store.delPicks(wk, deadIds);
    const live = picks
      .map((pick, i) => ({ pick, item: resolved[i]!.item }))
      .filter((l): l is { pick: Pick; item: Item } => l.item !== null);
    let isUp = false;
    const wasPosted =
      !!existing?.postId && (existing.outcome === 'posted' || existing.outcome === 'unpinned');
    if (wasPosted && deps.reddit.update && deps.reddit.exists) {
      try {
        isUp = await deps.reddit.exists(existing!.postId!);
      } catch (e) {
        // A failed read is not evidence the post is gone. Posting again could duplicate it.
        log(`weekly: could not check the post (${errName(e)})`);
        return await fail('Reddit refused the update');
      }
    }
    // A post is up and some lookups threw: a failed read is not a removal. Publishing the rest would
    // drop those cards, so leave the post as it is. The week record is not touched.
    if (isUp && resolved.some((r) => r.threw)) {
      log('weekly: a lookup failed, left the post as it is');
      return await fail("Reddit didn't answer");
    }
    // The week's post was deleted or removed on Reddit. Only a mod's Post now puts up another one.
    if (wasPosted && deps.reddit.exists && !isUp && !opts.force) {
      await clearStale(deps, wk, readAt, log);
      return { outcome: existing!.outcome as WeeklyResult['outcome'] };
    }
    if (opts.refresh && !isUp) return { outcome: (existing?.outcome ?? 'empty') as WeeklyResult['outcome'] };
    if (live.length === 0 && !isUp) {
      // Some fetches threw and the rest are dead: those picks may be fine, so do not call the week empty.
      if (resolved.some((r) => r.threw)) return await fail("Reddit didn't answer");
      await deps.store.setWeek(wk, { outcome: 'empty', at: now });
      return { outcome: 'empty' };
    }
    // A post is up and nothing live remains: some fetches may have thrown, so leave the post as it is.
    if (live.length === 0 && resolved.some((r) => r.threw)) {
      return { outcome: existing!.outcome as WeeklyResult['outcome'] };
    }

    // 4. Summaries for picks without a mod note.
    const key = pickKey(settings.geminiKey);
    // Only picks with neither a note nor a stored summary are sent.
    const needSummary = live.filter((l) => !l.pick.note.trim() && !l.pick.summary?.trim()).map((l) => l.item);
    let summaries = new Map<string, string>();
    if (!opts.refresh && settings.aiSummaries && key && needSummary.length) {
      try {
        summaries = await deps.ai.summarize(needSummary, key, normalizeModel(settings.geminiModel));
      } catch (e) {
        log(`weekly: summaries failed (${errName(e)})`);
        summaries = new Map();
      }
    }
    // Store each new line on its pick, so a republish doesn't call the AI again.
    for (const l of live) {
      const line = summaries.get(l.item.id)?.trim();
      if (!line || l.pick.note.trim()) continue;
      l.pick = { ...l.pick, summary: line };
      try {
        await patchPick(deps, wk, l.pick.id, { summary: line });
      } catch (e) {
        log(`weekly: could not store a summary (${errName(e)})`);
      }
    }
    const pickerNames = settings.pickerNames ?? 'choose-hidden';
    // Set for a post a mod put up with Post now: its dates end on that day.
    const through = isUp ? existing?.through : opts.force ? dayOf(now) : undefined;
    // An old post that is only being corrected doesn't notify people about picks from weeks ago.
    const leaveComments =
      settings.pickComments !== false &&
      (!postingOff || through !== undefined) &&
      !opts.refresh &&
      now - runAtForWeek(wk) < COMMENT_WINDOW_MS;

    // 5. Render.
    const title = renderTitle(settings.postTitle.trim() ? settings.postTitle : DEFAULT_TITLE, wk, through);
    const items: RenderItem[] = live.map((l) => ({
      ...l.item,
      note: l.pick.note,
      summary: l.pick.summary ?? '',
      pickId: l.pick.id,
      by: l.pick.by,
      showName: l.pick.showName,
    }));
    const body = renderBody({
      weekKey: wk,
      through,
      intro: settings.intro,
      items,
      reminders: settings.reminders,
      subredditName: deps.subredditName,
    }, settings.creditAuthors === true, pickerNames);

    const cards = buildCards(
      { weekKey: wk, through, intro: settings.intro, items, reminders: settings.reminders, subredditName: deps.subredditName },
      settings.creditAuthors === true,
      pickerNames,
    );

    // 6a. A post is already up for this week: update it in place. No new post, no re-pin.
    if (isUp && existing?.postId) {
      const upId = existing.postId;
      try {
        await deps.reddit.update!(upId, title, body, cards);
      } catch (e) {
        log(`weekly: update failed (${errName(e)})`);
        return await fail('Reddit refused the update');
      }
      // The web view reads the stored cards: the week stays marked until they are saved.
      if (await storeCards(deps, upId, cards, log)) await clearStale(deps, wk, readAt, log);
      else await markStale(deps, wk, log);
      try {
        await deps.store.setWeek(wk, { ...existing, count: live.length, at: now });
      } catch (e) {
        log(`weekly: could not record the week (${errName(e)})`);
      }
      if (leaveComments) await commentOnPicks(deps, wk, live, title, upId, opts.since ?? now, log);
      return { outcome: existing.outcome as WeeklyResult['outcome'] };
    }

    // 6. Submit.
    let postId: string;
    try {
      postId = await deps.reddit.submit(title, body, cards);
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      log(`weekly: submit failed (${errName(e)}: ${cut(oneLine(message), 80)})`);
      return await fail('Reddit refused the post');
    }

    // 7 to 9. The post is up. Nothing below may fail the run or schedule a retry.
    // The record first: without it, a run cut off here would post twice.
    let outcome: WeeklyResult['outcome'] = 'posted';
    const record: WeekRecord = { outcome, postId, count: live.length, at: now, ...(through ? { through } : {}) };
    try {
      await deps.store.setWeek(wk, record);
    } catch (e) {
      log(`weekly: could not record the week (${errName(e)})`);
    }
    if (await storeCards(deps, postId, cards, log)) await clearStale(deps, wk, readAt, log);
    else await markStale(deps, wk, log);
    // Until the record was written, an edit or a deletion couldn't see there was a post to update.
    try {
      if (contents(await deps.store.getPicks(wk)) !== contents(live.map((l) => l.pick))) await markStale(deps, wk, log);
    } catch (e) {
      log(`weekly: could not check for late changes (${errName(e)})`);
    }
    try {
      await deps.reddit.distinguish(postId);
    } catch (e) {
      log(`weekly: distinguish failed (${errName(e)})`);
    }
    let slot: number | null = null;
    try {
      const last = await deps.store.getLast().catch(() => null);
      slot = await deps.reddit.pin({ postId, last, preferred: settings.pinSlot ?? 2 });
    } catch (e) {
      log(`weekly: pinning failed (${errName(e)})`);
    }
    if (slot === null) {
      outcome = 'unpinned';
      try {
        await deps.store.setWeek(wk, { ...record, outcome });
      } catch (e) {
        log(`weekly: could not record the week (${errName(e)})`);
      }
    }
    try {
      await deps.store.setLast({ postId, slot });
    } catch (e) {
      log(`weekly: could not record the post (${errName(e)})`);
    }
    if (leaveComments) await commentOnPicks(deps, wk, live, title, postId, opts.since ?? now, log);
    return { outcome };
  } catch (e) {
    log(`weekly: failed (${errName(e)})`);
    return await fail('something went wrong while building it');
  } finally {
    if (claimed) {
      try {
        await deps.store.releaseWeek(wk);
      } catch (e) {
        log(`weekly: could not release the week (${errName(e)})`);
      }
    }
  }
}

/**
 * Writes fields onto the stored pick, reading it fresh so an edit made during the run is kept.
 * False when the pick was taken out meanwhile.
 */
async function patchPick(deps: WeeklyDeps, wk: string, id: string, fields: Partial<Pick>): Promise<boolean> {
  if (deps.store.patchPick) return deps.store.patchPick(wk, id, fields);
  const current = (await deps.store.getPicks(wk)).find((p) => p.id === id);
  if (!current) return false;
  await deps.store.putPicks(wk, [{ ...current, ...fields }]);
  return true;
}

/** What a post shows of its picks, to tell whether they changed during the run. */
const contents = (picks: Pick[]): string =>
  picks
    .map((p) => JSON.stringify([p.id, p.note, p.showName]))
    .sort()
    .join();

/** Saves the cards the web view reads. True when they were saved. */
async function storeCards(deps: WeeklyDeps, postId: string, cards: CardsData, log: (m: string) => void): Promise<boolean> {
  try {
    await deps.store.setCards(postId, cards);
    return true;
  } catch (e) {
    log(`weekly: could not store cards (${errName(e)})`);
    return false;
  }
}

async function markStale(deps: WeeklyDeps, wk: string, log: (m: string) => void): Promise<void> {
  try {
    await deps.store.markStale?.(wk);
  } catch (e) {
    log(`weekly: could not mark the week for republish (${errName(e)})`);
  }
}

/** Clears the week's republish mark if it was set before `before`. */
async function clearStale(deps: WeeklyDeps, wk: string, before: number, log: (m: string) => void): Promise<void> {
  try {
    await deps.store.clearStale?.(wk, before);
  } catch (e) {
    log(`weekly: could not clear the republish mark (${errName(e)})`);
  }
}

export type WaitingStore = {
  getWeek: (weekKey: string) => Promise<WeekRecord | null>;
  getPicks: (weekKey: string) => Promise<Pick[]>;
};

export type RollStore = WaitingStore & {
  putPicks: (weekKey: string, picks: Pick[]) => Promise<void>;
  delPicks: (weekKey: string, ids: string[]) => Promise<void>;
};

/**
 * The earlier weeks whose picks never posted (failed, posting switched off, no run at all, or empty
 * when a pick came in after), newest week first, at most MAX_ROLL_WEEKS back. Weeks with posting off
 * don't count toward that limit. A posted week is passed over, since leftovers can sit behind it. A
 * week with no record is one whose run never finished, once its run is well past. The walk stops at a
 * failed week still inside its retry window, which is left for its retry; Post now (`manual`) takes that
 * week's picks along, and the retry then finds nothing to post.
 */
async function waitingWeeks(
  store: WaitingStore,
  wk: string,
  now: number,
  manual = false,
): Promise<{ wk: string; picks: Pick[] }[]> {
  const window = manual ? RUNNING_MS : RETRY_WINDOW_MS;
  const sources: { wk: string; picks: Pick[] }[] = [];
  let prev = prevWeekKey(wk);
  for (let i = 0, back = 0; i < MAX_ROLL_WEEKS && back < WEEKS_KEPT; back++, prev = prevWeekKey(prev)) {
    const rec = await store.getWeek(prev);
    if (rec?.outcome !== 'off') i++;
    if (rec?.outcome === 'posted' || rec?.outcome === 'unpinned') continue;
    if (!rec && now - runAtForWeek(prev) < MISSED_RUN_MS) continue;
    if (rec?.outcome === 'failed' && rec.at !== undefined && now - rec.at < window) break;
    const old = await store.getPicks(prev);
    if (old.length) sources.push({ wk: prev, picks: old });
  }
  return sources;
}

/**
 * How many picks in earlier weeks that never posted are waiting to join a post: the ones the next
 * weekly run would roll in, room allowing. Reads only. Never throws.
 */
export async function countWaiting(
  store: WaitingStore,
  wk: string,
  now: number,
  log: (m: string) => void,
): Promise<number> {
  try {
    const sources = await waitingWeeks(store, wk, now);
    if (sources.length === 0) return 0;
    const have = new Set((await store.getPicks(wk)).map((p) => p.id));
    const ids = new Set(sources.flatMap((s) => s.picks.map((p) => p.id)).filter((id) => !have.has(id)));
    return ids.size;
  } catch (e) {
    log(`weekly: could not count waiting picks (${errName(e)})`);
    return 0;
  }
}

/** The picks Post now would post: the week's own, and those waiting in earlier weeks while there is room. */
export async function picksForPost(store: WaitingStore, wk: string, now: number, max: number = MAX_PICKS): Promise<Pick[]> {
  const own = await store.getPicks(wk);
  const have = new Set(own.map((p) => p.id));
  const out = [...own];
  const waiting = (await waitingWeeks(store, wk, now, true)).flatMap((s) => s.picks).sort((a, b) => a.at - b.at);
  for (const p of waiting) {
    if (out.length >= max) break;
    if (have.has(p.id)) continue;
    have.add(p.id);
    out.push(p);
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Moves the picks of earlier weeks that never posted into `wk`, oldest pick first, until `wk`
 * holds `max`. Picks over the cap stay in their week and roll into a later one. Returns how many
 * are left waiting. Never throws. Only the weekly run calls it, while it holds the week's claim.
 */
export async function rollFailedWeeks(
  store: RollStore,
  wk: string,
  now: number,
  log: (m: string) => void,
  max: number = MAX_PICKS,
  manual = false,
): Promise<number> {
  try {
    const sources = await waitingWeeks(store, wk, now, manual);
    if (sources.length === 0) return 0;
    const have = new Set((await store.getPicks(wk)).map((p) => p.id));
    let room = max - have.size;
    const all = sources
      .flatMap((s) => s.picks.map((pick) => ({ from: s.wk, pick })))
      .sort((a, b) => a.pick.at - b.pick.at);
    const moved: Pick[] = [];
    const done = new Map<string, string[]>();
    let waiting = 0;
    for (const x of all) {
      const already = have.has(x.pick.id);
      if (!already && room <= 0) {
        waiting++;
        continue;
      }
      if (!already) {
        moved.push(x.pick);
        have.add(x.pick.id);
        room--;
      }
      done.set(x.from, [...(done.get(x.from) ?? []), x.pick.id]);
    }
    await store.putPicks(wk, moved);
    for (const [from, ids] of done) await store.delPicks(from, ids);
    return waiting;
  } catch (e) {
    log(`weekly: could not roll over failed weeks (${errName(e)})`);
    return 0;
  }
}

/**
 * Updates in place every published week marked for republish. A week whose record no longer names
 * a post, or whose post is gone, loses its mark without a new post. Never throws.
 */
export async function republishStale(deps: WeeklyDeps, since = deps.now()): Promise<void> {
  const log = deps.log ?? ((m: string) => console.error(m));
  if (!deps.store.staleWeeks || !deps.reddit.update || !deps.reddit.exists) return;
  let weeks: string[];
  try {
    weeks = await deps.store.staleWeeks();
  } catch (e) {
    log(`weekly: could not read the weeks to republish (${errName(e)})`);
    return;
  }
  for (const wk of weeks) {
    // Out of time in this request: the rest stay marked for the next one.
    if (deps.now() - since > RUN_BUDGET_MS) return;
    try {
      const readAt = deps.now();
      const rec = await deps.store.getWeek(wk);
      if (!isPostedRecord(rec) || !(await deps.reddit.exists(rec.postId))) {
        await clearStale(deps, wk, readAt, log);
        continue;
      }
      await runWeekly(deps, { attempt: 2, weekKey: wk, since });
    } catch (e) {
      log(`weekly: republish of a marked week failed (${errName(e)})`);
    }
  }
}

/**
 * Refreshes the `max` published posts that went longest without one, so a card leaves when its author's
 * account is deleted (Reddit sends no event for that) or when a delete event never arrived. Never throws.
 */
export async function refreshOldest(deps: WeeklyDeps, max: number): Promise<string[]> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const done: string[] = [];
  try {
    const now = deps.now();
    const weeks = recentWeeks(now, WEEKS_KEPT);
    const recs = await Promise.all(weeks.map((wk) => deps.store.getWeek(wk)));
    const due = weeks
      .map((wk, i) => ({ wk, rec: recs[i] }))
      .filter((w) => isPostedRecord(w.rec))
      .sort((a, b) => (a.rec!.at ?? 0) - (b.rec!.at ?? 0));
    for (const { wk } of due) {
      if (done.length >= max) break;
      // Posts from before picks were kept per week have none stored: leave their cards alone.
      if ((await deps.store.getPicks(wk)).length === 0) continue;
      await runWeekly(deps, { attempt: 2, weekKey: wk, refresh: true });
      done.push(wk);
    }
  } catch (e) {
    log(`weekly: refresh failed (${errName(e)})`);
  }
  return done;
}

/**
 * One distinguished comment on each picked post or comment that has none yet. Never throws. Stops when
 * the run is close to Reddit's time limit: the week is marked and a retry leaves the rest.
 */
async function commentOnPicks(
  deps: WeeklyDeps,
  wk: string,
  live: { pick: Pick; item: Item }[],
  title: string,
  weeklyPostId: string,
  startedAt: number,
  log: (m: string) => void,
): Promise<void> {
  const comment = deps.reddit.commentOnPick;
  if (!comment) return;
  const permalink = `https://www.reddit.com/comments/${weeklyPostId.replace(/^t3_/, '')}`;
  for (const l of live) {
    if (l.pick.commentId) continue;
    if (deps.now() - startedAt > RUN_BUDGET_MS) {
      await markStale(deps, wk, log);
      try {
        await deps.scheduleRetry({ id: 'comments-' + wk, runAt: deps.now() + 60 * 1000, updateOnly: true });
      } catch (e) {
        log(`weekly: could not schedule the rest of the comments (${errName(e)})`);
      }
      return;
    }
    try {
      const commentId = await comment(l.item, pickedCommentText(l.item.kind, title, permalink));
      // Taken out while the comment was being written: take the comment back too.
      if (!(await patchPick(deps, wk, l.pick.id, { commentId }))) await deps.reddit.deleteComment?.(commentId);
    } catch (e) {
      log(`weekly: pick comment failed (${errName(e)})`);
    }
  }
}
