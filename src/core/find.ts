import { REPEAT_WEEKS } from './config.ts';
import type { Pick } from './config.ts';
import type { PickPlace, WeekRecord } from './forms.ts';
import { weekLabel, prevWeekKey } from './week.ts';
import { isPostedRecord } from './weekly.ts';

export type Found = { wk: string; pick: Pick; record: WeekRecord | null };

/**
 * The pick already made of this post or comment: in the week open for picks, or in one of the weeks
 * before it, posted or still waiting. Null when it is new.
 */
export async function findPick(
  store: {
    getPick: (weekKey: string, id: string) => Promise<Pick | null>;
    getWeek: (weekKey: string) => Promise<WeekRecord | null>;
  },
  openWk: string,
  id: string,
): Promise<Found | null> {
  const weeks = [openWk];
  while (weeks.length <= REPEAT_WEEKS) weeks.push(prevWeekKey(weeks.at(-1)!));
  const picks = await Promise.all(weeks.map((wk) => store.getPick(wk, id)));
  const i = picks.findIndex((p) => p !== null);
  if (i < 0) return null;
  return { wk: weeks[i]!, pick: picks[i]!, record: await store.getWeek(weeks[i]!) };
}

/** What the edit form says about where the pick is. `count` is the open week's number of picks. */
export function placeOf(found: Found, openWk: string, count: number): PickPlace {
  if (isPostedRecord(found.record)) return { kind: 'posted', week: weekLabel(found.wk, found.record.through) };
  if (found.wk === openWk) return { kind: 'open', count };
  return { kind: 'waiting', week: weekLabel(found.wk) };
}
