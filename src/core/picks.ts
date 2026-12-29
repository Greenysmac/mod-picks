import type { Pick } from './config.ts';

export function samePick(a: Pick, b: Pick): boolean {
  return a.id === b.id && a.postId === b.postId && a.note === b.note && a.by === b.by && a.at === b.at;
}

/** Ids from `snapshot` whose stored version in `current` is still the same. Changed or missing ones are left out. */
export function unchangedIds(snapshot: Pick[], current: Map<string, Pick>): string[] {
  return snapshot.filter((p) => {
    const now = current.get(p.id);
    return now !== undefined && samePick(p, now);
  }).map((p) => p.id);
}

export type AddResult = 'added' | 'exists' | 'full';

/**
 * Adds a pick only if it is new and the week has room. The write comes first and the count after,
 * so two mods saving at once cannot both slip past the limit. An over-limit write is taken back.
 */
export async function addPickIfRoom(
  store: {
    addIfAbsent: (pick: Pick) => Promise<boolean>;
    count: () => Promise<number>;
    del: (ids: string[]) => Promise<void>;
  },
  pick: Pick,
  max: number,
): Promise<AddResult> {
  if (!(await store.addIfAbsent(pick))) return 'exists';
  if ((await store.count()) > max) {
    await store.del([pick.id]);
    return 'full';
  }
  return 'added';
}

/**
 * How many picks are live: the same count the week form shows. A pick whose post or comment is
 * removed or deleted does not count. Stored but dead picks are ignored here, not deleted.
 */
export async function countLivePicks(
  getPicks: () => Promise<Pick[]>,
  resolve: (id: string) => Promise<{ item: unknown | null }>,
): Promise<number> {
  const picks = await getPicks();
  const resolved = await Promise.all(picks.map((p) => resolve(p.id)));
  return resolved.filter((r) => r.item).length;
}
