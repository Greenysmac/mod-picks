import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardsReply } from './cardsApi.ts';
import type { CardsData } from './cards.ts';

const data: CardsData = { v: 1, weekKey: '2026-11-30', week: 'Nov 30 to Dec 6', intro: '', reminders: [], cards: [], subredditName: 'x', hasSummary: false };

test('found data is a 200', async () => {
  const r = await cardsReply('t3_a', async () => data);
  assert.equal(r.status, 200);
});

test('no post id and no stored data are 404', async () => {
  assert.equal((await cardsReply(undefined, async () => data)).status, 404);
  assert.equal((await cardsReply('t3_a', async () => null)).status, 404);
});

test('a failed read is a 5xx so the client can retry, and the log has no message text', async () => {
  const logs: string[] = [];
  const r = await cardsReply('t3_a', async () => { throw new Error('secret redis detail'); }, (l) => logs.push(l));
  assert.equal(r.status, 500);
  assert.deepEqual(logs, ['cards read failed: Error']);
});

test('by is added for mods only', async () => {
  const data = {
    v: 1, weekKey: 'w', week: 'w', intro: '', reminders: [], subredditName: 's', hasSummary: false,
    cards: [{ pickId: 'a', pickedBy: '', kind: 'post', title: 't', author: 'x', url: 'u', note: '', summary: '' }],
  } as unknown as import('./cards.ts').CardsData;
  const byFor = async () => ({ a: 'ann' });
  const asMod = await cardsReply('p', async () => data, undefined, { isMod: async () => true, byFor });
  assert.equal(asMod.status === 200 && asMod.body.cards[0]?.by, 'ann');
  const asMember = await cardsReply('p', async () => data, undefined, { isMod: async () => false, byFor });
  assert.equal(asMember.status === 200 && 'by' in asMember.body.cards[0]!, false);
  const failing = await cardsReply('p', async () => data, () => {}, { isMod: async () => true, byFor: async () => { throw new Error('x'); } });
  assert.equal(failing.status === 200 && 'by' in failing.body.cards[0]!, false);
});
