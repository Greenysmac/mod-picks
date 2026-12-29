import type { Pick } from './config.ts';
import { checkNote } from './forms.ts';
import { canEdit } from './perms.ts';

export type EditResult = 'saved' | 'removed' | 'forbidden' | 'missing' | 'tooLong' | 'pending';

/** True when a weekly run left the week's post updated (or had nothing to update). */
export const republished = (outcome: string): boolean => outcome !== 'failed' && outcome !== 'busy';

export type EditDeps = {
  store: {
    getPick: (weekKey: string, id: string) => Promise<Pick | null>;
    /** Changes the given fields and keeps the rest as stored. False when the pick is gone. */
    patchPick: (weekKey: string, id: string, fields: Partial<Pick>) => Promise<boolean>;
    delPicks: (weekKey: string, ids: string[]) => Promise<void>;
    getWeek: (weekKey: string) => Promise<{ outcome: string; postId?: string } | null>;
    /** The week's "needs republish" marker, set when a republish did not go through. */
    isStale?: (weekKey: string) => Promise<boolean>;
    markStale?: (weekKey: string) => Promise<void>;
  };
  reddit: {
    deleteComment?: (commentId: string) => Promise<void>;
  };
  /** Rebuilds the week's post in place. Called only for a week whose post is up. True when the post was updated. */
  republish: (weekKey: string) => Promise<boolean>;
  log?: (message: string) => void;
};

export type EditInput = {
  weekKey: string;
  pickId: string;
  /** The editing mod. */
  username: string;
  perms: string[];
  isMod: boolean;
  note: string;
  /** Ignored unless `username` made the pick. */
  showName?: boolean;
  drop: boolean;
  now: number;
};

/**
 * Edits or removes one pick, after the server-side permission check. A change to a week whose post
 * is up republishes that post; if that does not go through the edit is kept, the week is marked for
 * republish and the answer is 'pending'. An edit that changes nothing writes nothing and answers
 * 'saved'; on a marked week it still republishes, so saving again is the retry. A pick already gone
 * from a marked week answers 'missing' after the same retry.
 */
export async function applyEdit(deps: EditDeps, input: EditInput): Promise<EditResult> {
  if (!input.isMod) return 'forbidden';
  const log = deps.log ?? ((m: string) => console.error(m));
  const stale = deps.store.isStale ? await deps.store.isStale(input.weekKey).catch(() => false) : false;

  const republishIfUp = async (): Promise<boolean> => {
    const week = await deps.store.getWeek(input.weekKey);
    if (!(week?.postId && (week.outcome === 'posted' || week.outcome === 'unpinned'))) return true;
    let updated = false;
    try {
      updated = await deps.republish(input.weekKey);
    } catch (e) {
      log(`edit: republish failed (${e instanceof Error ? e.name : 'Error'})`);
    }
    if (!updated) {
      try {
        await deps.store.markStale?.(input.weekKey);
      } catch (e) {
        log(`edit: could not mark the week for republish (${e instanceof Error ? e.name : 'Error'})`);
      }
    }
    return updated;
  };

  const pick = await deps.store.getPick(input.weekKey, input.pickId);
  if (!pick) {
    if (stale) await republishIfUp();
    return 'missing';
  }
  if (!canEdit({ username: input.username, pickBy: pick.by, isMod: input.isMod, perms: input.perms })) {
    return 'forbidden';
  }

  let next: Partial<Pick> | null = null;
  if (!input.drop) {
    const { note, tooLong } = checkNote(input.note);
    if (tooLong) return 'tooLong';
    const own = input.username.toLowerCase() === pick.by.toLowerCase();
    const showName = own && typeof input.showName === 'boolean' ? input.showName : pick.showName;
    if (note === pick.note && showName === pick.showName) {
      if (!stale) return 'saved';
      return (await republishIfUp()) ? 'saved' : 'pending';
    }
    next = { note, showName, editedBy: input.username, editedAt: input.now };
  }

  if (next) {
    // Another mod took it out while this form was open: don't bring it back.
    if (!(await deps.store.patchPick(input.weekKey, pick.id, next))) return 'missing';
  } else {
    await deps.store.delPicks(input.weekKey, [pick.id]);
    if (pick.commentId && deps.reddit.deleteComment) {
      try {
        await deps.reddit.deleteComment(pick.commentId);
      } catch (e) {
        log(`edit: could not delete a pick comment (${e instanceof Error ? e.name : 'Error'})`);
      }
    }
  }

  if (!(await republishIfUp())) return 'pending';
  return next ? 'saved' : 'removed';
}
