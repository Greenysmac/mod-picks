import { redis } from '@devvit/web/server';
import { CARDS_TTL_SECONDS, PENDING_TTL_SECONDS, PICKS_TTL_SECONDS, weekTtlSeconds } from '../core/config.ts';
import type { Pick } from '../core/config.ts';
import { pickWeek, runAtForWeek } from '../core/week.ts';
import type { WeekRecord } from '../core/forms.ts';
import type { CardsData } from '../core/cards.ts';
import type { LastPost } from '../core/weekly.ts';

const PICKS = 'picks';
const LAST = 'last';
const pendingKey = (userId: string) => `pending:${userId}`;
const cardsKey = (postId: string) => `cards:${postId}`;
const weekKey = (wk: string) => `week:${wk}`;

function parse<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Picks live in one hash per week: `picks:<weekKey>`. Runs never clear them. */
const picksKey = (wk: string) => `${PICKS}:${wk}`;

export async function getPicks(wk: string): Promise<Pick[]> {
  const all = await redis.hGetAll(picksKey(wk));
  const out: Pick[] = [];
  for (const raw of Object.values(all)) {
    const p = parse<Pick>(raw);
    if (p && typeof p.id === 'string') out.push(p);
  }
  return out.sort((a, b) => a.at - b.at);
}

export async function getPick(wk: string, id: string): Promise<Pick | null> {
  return parse<Pick>(await redis.hGet(picksKey(wk), id));
}

/** Writes picks and resets the expiry on the week's hash. */
export async function putPicks(wk: string, picks: Pick[]): Promise<void> {
  if (picks.length === 0) return;
  const fields: Record<string, string> = {};
  for (const p of picks) fields[p.id] = JSON.stringify(p);
  await redis.hSet(picksKey(wk), fields);
  await redis.expire(picksKey(wk), PICKS_TTL_SECONDS);
}

/**
 * Changes some fields of a stored pick and keeps the rest, even when another request writes the same
 * pick at that moment (a mod's note and the app's comment id must both land). False when the pick is gone.
 */
export async function patchPick(wk: string, id: string, fields: Partial<Pick>): Promise<boolean> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const txn = await redis.watch(picksKey(wk));
    const current = await getPick(wk, id);
    if (!current) {
      await txn.unwatch();
      return false;
    }
    try {
      await txn.multi();
      await txn.hSet(picksKey(wk), { [id]: JSON.stringify({ ...current, ...fields }) });
      const result = await txn.exec();
      if (Array.isArray(result) && result.length > 0) return true;
    } catch {
      // the week's picks changed while we were writing: read again
    }
  }
  throw new Error('the pick kept changing');
}

/** Writes the pick only if its id is not in the week yet. Returns true when it wrote. */
export async function addPickIfAbsent(wk: string, pick: Pick): Promise<boolean> {
  const wrote = await redis.hSetNX(picksKey(wk), pick.id, JSON.stringify(pick));
  await redis.expire(picksKey(wk), PICKS_TTL_SECONDS);
  return wrote === 1;
}

export async function countPicks(wk: string): Promise<number> {
  return redis.hLen(picksKey(wk));
}

export async function delPicks(wk: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await redis.hDel(picksKey(wk), ids);
}

/**
 * Moves picks left in the old single `picks` hash into their weeks, then deletes it. A pick already
 * in its week is not overwritten. Safe to run twice: the second run finds nothing.
 */
export async function migrateOldPicks(): Promise<void> {
  const all = await redis.hGetAll(PICKS);
  const raws = Object.values(all);
  if (raws.length === 0) return;
  for (const raw of raws) {
    const old = parse<Partial<Pick>>(raw);
    if (!old || typeof old.id !== 'string' || typeof old.at !== 'number') continue;
    const pick = { ...old, showName: old.showName ?? false } as Pick;
    const wk = pickWeek(pick.at);
    await redis.hSetNX(picksKey(wk), pick.id, JSON.stringify(pick));
    await redis.expire(picksKey(wk), PICKS_TTL_SECONDS);
  }
  await redis.del(PICKS);
}

const lockKey = (wk: string) => `lock:week:${wk}`;
// Reddit stops a request at 30 seconds, so a claim older than this is a run that was cut off. Shorter than
// the hour to the retry, so the retry is never turned away by it.
const LOCK_SECONDS = 5 * 60;

/** Claims the week for one run. Returns false when another run holds it. Expires on its own. */
export async function claimWeek(wk: string): Promise<boolean> {
  const key = lockKey(wk);
  if ((await redis.hSetNX(key, 'claimed', String(Date.now()))) !== 1) {
    // A run cut off before it could set the expiry leaves a claim that never ends: take over an old one.
    const txn = await redis.watch(key);
    const at = Number(await redis.hGet(key, 'claimed'));
    if (Date.now() - at < LOCK_SECONDS * 1000) {
      await txn.unwatch();
      return false;
    }
    try {
      await txn.multi();
      await txn.hSet(key, { claimed: String(Date.now()) });
      const result = await txn.exec();
      if (!Array.isArray(result) || result.length === 0) return false;
    } catch {
      return false; // another run took it first
    }
  }
  await redis.expire(key, LOCK_SECONDS);
  return true;
}

export async function releaseWeek(wk: string): Promise<void> {
  await redis.del(lockKey(wk));
}

/** What a mod's open form is about: the pick's id and the week it is in. */
export type Pending = { wk: string; id: string };

export async function setPending(userId: string, wk: string, id: string): Promise<void> {
  await redis.set(pendingKey(userId), JSON.stringify({ wk, id }));
  await redis.expire(pendingKey(userId), PENDING_TTL_SECONDS);
}

export async function getPending(userId: string): Promise<Pending | null> {
  const p = parse<Pending>(await redis.get(pendingKey(userId)));
  return p && typeof p.wk === 'string' && typeof p.id === 'string' ? p : null;
}

export async function delPending(userId: string): Promise<void> {
  await redis.del(pendingKey(userId));
}

export async function getWeek(wk: string): Promise<WeekRecord | null> {
  return parse<WeekRecord>(await redis.get(weekKey(wk)));
}

export async function setWeek(wk: string, record: WeekRecord): Promise<void> {
  await redis.set(weekKey(wk), JSON.stringify(record));
  await redis.expire(weekKey(wk), weekTtlSeconds(record.outcome));
}

/** Published weeks whose post could not be updated: one hash, field = week key, value = when it was marked. */
const STALE = 'stale';

export async function isStale(wk: string): Promise<boolean> {
  return Boolean(await redis.hGet(STALE, wk));
}

export async function markStale(wk: string): Promise<void> {
  await redis.hSet(STALE, { [wk]: String(Date.now()) });
  await redis.expire(STALE, PICKS_TTL_SECONDS);
}

/**
 * Clears the week's mark only if it was set before `before` (when the run read the picks). A mark
 * set later, by an edit the run may have missed, stays. Watches the hash, so a mark written between
 * the read and the delete makes the delete fail and the check runs again.
 */
export async function clearStale(wk: string, before: number): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const txn = await redis.watch(STALE);
    const raw = await redis.hGet(STALE, wk);
    // A mark without a readable time is treated as old.
    const at = Number(raw);
    if (raw === undefined || (Number.isFinite(at) && at >= before)) {
      await txn.unwatch();
      return;
    }
    try {
      await txn.multi();
      await txn.hDel(STALE, [wk]);
      const result = await txn.exec();
      if (Array.isArray(result) && result.length > 0) return;
    } catch {
      // the hash changed while we were clearing: read it again
    }
  }
  // Still changing: leave the mark. The worst case is one extra update of the post.
}

export async function staleWeeks(): Promise<string[]> {
  return Object.keys(await redis.hGetAll(STALE));
}

export async function getLast(): Promise<LastPost | null> {
  return parse<LastPost>(await redis.get(LAST));
}

export async function setLast(last: LastPost): Promise<void> {
  await redis.set(LAST, JSON.stringify(last));
}

export async function setCards(postId: string, data: CardsData): Promise<void> {
  // One call, so the value can't exist without its expiry. Counted from the week's Monday, not from now,
  // so refreshing a post does not keep its cards longer.
  const until = Math.max(runAtForWeek(data.weekKey) + CARDS_TTL_SECONDS * 1000, Date.now() + 24 * 3600 * 1000);
  await redis.set(cardsKey(postId), JSON.stringify(data), { expiration: new Date(until) });
}

const MODS = 'mods';
const MODS_SECONDS = 5 * 60;

/** The team's usernames, lowercase, read from Reddit in the last five minutes. Null when not known. */
export async function getMods(): Promise<string[] | null> {
  const names = parse<string[]>(await redis.get(MODS));
  return Array.isArray(names) ? names : null;
}

export async function setMods(names: string[]): Promise<void> {
  await redis.set(MODS, JSON.stringify(names), { expiration: new Date(Date.now() + MODS_SECONDS * 1000) });
}

export async function delCards(postId: string): Promise<void> {
  await redis.del(cardsKey(postId));
}

export async function getCards(postId: string): Promise<CardsData | null> {
  return parse<CardsData>(await redis.get(cardsKey(postId)));
}
