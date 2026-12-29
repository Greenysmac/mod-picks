/** The pinned spot a new picks post takes when last week's is not pinned. Team setting `pinSlot`. */
export type PinSlot = 1 | 2;

/** The setting's value, which may arrive as a string or a one-entry array. Second unless it says first. */
export function parsePinSlot(value: unknown): PinSlot {
  return (Array.isArray(value) ? value[0] : value) === 'first' ? 1 : 2;
}

/**
 * The spot for a new picks post: the one last week's picks post holds now, else the team's choice.
 * `pinnedIds` are the pinned posts in order, so the nth id holds spot n. Pinning into a held spot
 * replaces the post there. Nothing is unpinned first: Reddit would move the other pinned post up into
 * the empty spot, and the new post would then replace that one.
 */
export function chooseSlot(pinnedIds: string[], lastPostId: string | null | undefined, preferred: PinSlot): PinSlot {
  const at = lastPostId ? pinnedIds.indexOf(lastPostId) : -1;
  if (at === 0) return 1;
  if (at === 1) return 2;
  return preferred;
}
