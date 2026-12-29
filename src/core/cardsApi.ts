import type { CardsData } from './cards.ts';

export type CardsReply =
  | { status: 200; body: CardsData }
  | { status: 404; body: { error: 'missing' } }
  | { status: 500; body: { error: 'unavailable' } };

/** 404 only when there is nothing to show for good. A failed read is a 500, so the client offers "Try again". */
export async function cardsReply(
  postId: string | undefined,
  getCards: (postId: string) => Promise<CardsData | null>,
  log: (line: string) => void = () => {},
  /** Adds each card's real picker (`by`) for moderators. Without it, or for a non-mod, `by` is never sent. */
  mod?: { isMod: () => Promise<boolean>; byFor: (weekKey: string) => Promise<Record<string, string>> },
): Promise<CardsReply> {
  if (!postId) return { status: 404, body: { error: 'missing' } };
  try {
    const data = await getCards(postId);
    if (!data) return { status: 404, body: { error: 'missing' } };
    if (mod) {
      try {
        if (await mod.isMod()) {
          const by = await mod.byFor(data.weekKey);
          return { status: 200, body: { ...data, cards: data.cards.map((c) => (by[c.pickId] ? { ...c, by: by[c.pickId] } : c)) } };
        }
      } catch (e) {
        log(`cards picker lookup failed: ${e instanceof Error ? e.name : 'Error'}`);
      }
    }
    return { status: 200, body: data };
  } catch (e) {
    log(`cards read failed: ${e instanceof Error ? e.name : 'Error'}`);
    return { status: 500, body: { error: 'unavailable' } };
  }
}
