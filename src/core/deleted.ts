import type { CardsData } from './cards.ts';
import type { Pick } from './config.ts';
import type { WeekRecord } from './forms.ts';
import { isPostedRecord } from './weekly.ts';

export type DeletedDeps = {
  store: {
    getPicks: (weekKey: string) => Promise<Pick[]>;
    delPicks: (weekKey: string, ids: string[]) => Promise<void>;
    getWeek: (weekKey: string) => Promise<WeekRecord | null>;
    getCards: (postId: string) => Promise<CardsData | null>;
    setCards: (postId: string, data: CardsData) => Promise<void>;
    markStale: (weekKey: string) => Promise<void>;
  };
  /** Brings the week's post in line, text version included. True when it was updated. */
  refresh: (weekKey: string) => Promise<boolean>;
  log?: (message: string) => void;
};

/** Which picks a delete event is about: the post and every comment picked under it, or the one comment. */
export type Deleted = { postId: string } | { commentId: string };

const matches = (pick: Pick, gone: Deleted): boolean =>
  'postId' in gone ? pick.id === gone.postId || pick.postId === gone.postId : pick.id === gone.commentId;

/**
 * Forgets a deleted or removed post or comment in every week it was picked in. In a week whose post
 * is up its card goes from the stored cards first, so nothing deleted is shown or kept, then the post
 * is refreshed; if that does not go through the week is marked and the next run does it. Safe to run
 * twice. Returns the weeks it changed.
 */
export async function forgetDeleted(deps: DeletedDeps, weeks: string[], gone: Deleted): Promise<string[]> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const stored = await Promise.all(weeks.map((wk) => deps.store.getPicks(wk)));
  const changed: string[] = [];
  for (const [i, wk] of weeks.entries()) {
    const ids = stored[i]!.filter((p) => matches(p, gone)).map((p) => p.id);
    if (ids.length === 0) continue;
    await deps.store.delPicks(wk, ids);
    changed.push(wk);
    const rec = await deps.store.getWeek(wk);
    if (!isPostedRecord(rec)) continue;
    let ok = false;
    try {
      const cards = await deps.store.getCards(rec.postId);
      if (cards) await deps.store.setCards(rec.postId, { ...cards, weekKey: wk, cards: cards.cards.filter((c) => !ids.includes(c.pickId)) });
      ok = await deps.refresh(wk);
    } catch (e) {
      log(`deleted: could not update a post (${e instanceof Error ? e.name : 'Error'})`);
    }
    if (!ok) await deps.store.markStale(wk);
  }
  return changed;
}
