/** How many placeholder cards to show while loading: no more than the post can hold (1, 2 or 3). */
export function skeletonCount(count: number | null): number {
  if (count === null || !Number.isFinite(count)) return 3;
  return Math.min(3, Math.max(1, Math.floor(count)));
}

/** Label for the button that opens the full list, with correct singular and plural. */
export function seeAllLabel(total: number, hasReminders: boolean): string {
  const base = total === 1 ? 'See the pick' : `See all ${total} picks`;
  return hasReminders ? `${base} and reminders` : base;
}
