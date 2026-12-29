import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCards, postHeight, previewText } from './cards.ts';
import type { RenderItem } from './render.ts';
import { weekLabel } from './week.ts';
import { splitReminders } from './text.ts';

const WEEK_KEY = '2026-12-07';

const items: RenderItem[] = [
  {
    id: 't3_abc123',
    kind: 'post',
    postId: 't3_abc123',
    title: 'Matching skin tones across two cameras',
    author: 'someone',
    url: 'https://www.reddit.com/r/colorists/comments/abc123/',
    excerpt: '',
    note: "  Best walkthrough\nof a CST workflow.  ",
    summary: '',
  },
  {
    id: 't1_def456',
    kind: 'comment',
    postId: 't3_abc123',
    title: 'Is a calibrated monitor worth it?',
    author: 'other',
    url: 'https://www.reddit.com/r/colorists/comments/abc123/_/def456/',
    excerpt: '',
    note: '',
    summary: ' Explains why a probe beats eyeballing. ',
  },
  {
    id: 't3_ghi789',
    kind: 'post',
    postId: 't3_ghi789',
    title: 'Grading night exteriors',
    author: 'third',
    url: 'https://www.reddit.com/r/colorists/comments/ghi789/',
    excerpt: '',
    note: '',
    summary: '',
  },
];

const base = { weekKey: WEEK_KEY, intro: '', items, reminders: '', subredditName: 'colorists' };

test('credit on prefixes u/, credit off prints the bare name', () => {
  assert.equal(buildCards(base, true).cards[0]!.author, 'u/someone');
  assert.equal(buildCards(base, false).cards[0]!.author, 'someone');
});

test('a note wins over a summary', () => {
  const withBoth = [{ ...items[0]!, summary: 'AI line' }];
  const c = buildCards({ ...base, items: withBoth }, false);
  assert.equal(c.cards[0]!.note, 'Best walkthrough of a CST workflow.');
  assert.equal(c.cards[0]!.summary, '');
  assert.equal(c.hasSummary, false);
});

test('a summary is kept (trimmed) when there is no note', () => {
  const c = buildCards(base, false);
  assert.equal(c.cards[1]!.note, '');
  assert.equal(c.cards[1]!.summary, 'Explains why a probe beats eyeballing.');
  assert.equal(c.hasSummary, true);
});

test('hasSummary is false when no card shows a summary', () => {
  assert.equal(buildCards({ ...base, items: [items[0]!, items[2]!] }, false).hasSummary, false);
});

test('a card with neither note nor summary has both empty', () => {
  const c = buildCards(base, false).cards[2]!;
  assert.equal(c.note, '');
  assert.equal(c.summary, '');
});

test('reminders are split on ;, trimmed, empties dropped', () => {
  const c = buildCards({ ...base, reminders: ' Be kind ;; Read the rules ; ' }, false);
  assert.deepEqual(c.reminders, ['Be kind', 'Read the rules']);
  assert.deepEqual(buildCards(base, false).reminders, []);
});

test('splitReminders matches what the text post uses', () => {
  assert.deepEqual(splitReminders('a; b;'), ['a', 'b']);
});

test('intro is trimmed, and empty when blank', () => {
  assert.equal(buildCards({ ...base, intro: '  Hello mods \n' }, false).intro, 'Hello mods');
  assert.equal(buildCards({ ...base, intro: '   ' }, false).intro, '');
});

test('comment cards carry the title of the post they are on', () => {
  const c = buildCards(base, false).cards[1]!;
  assert.equal(c.kind, 'comment');
  assert.equal(c.title, 'Is a calibrated monitor worth it?');
  assert.equal(c.url, items[1]!.url);
});

test('pick order is kept; week, subreddit and version are set', () => {
  const c = buildCards(base, false);
  assert.deepEqual(
    c.cards.map((x) => x.title),
    items.map((i) => i.title),
  );
  assert.equal(c.v, 1);
  assert.equal(c.week, weekLabel(WEEK_KEY));
  assert.equal(c.subredditName, 'colorists');
});

test('postHeight: 260 for 1 pick, 416 for 2, 512 for 3 or more', () => {
  assert.equal(postHeight(1), 260);
  assert.equal(postHeight(2), 416);
  assert.equal(postHeight(3), 512);
  assert.equal(postHeight(25), 512);
});

test('postHeight leaves room for the reminders button when one or two picks fit', () => {
  assert.equal(postHeight(1, true), 320);
  assert.equal(postHeight(2, true), 460);
  assert.equal(postHeight(3, true), 512);
});

test('cards carry the pick id and the week key', () => {
  const c = buildCards(base, false);
  assert.equal(c.weekKey, WEEK_KEY);
  assert.equal(c.cards[0]!.pickId, 't3_abc123');
  assert.equal(c.cards[1]!.pickId, 't1_def456');
});

test('pickedBy follows the pick and the team mode, bare name', () => {
  const picked: RenderItem[] = [
    { ...items[0]!, pickId: 't3_abc123', by: 'modann', showName: true },
    { ...items[1]!, pickId: 't1_def456', by: 'sam', showName: false },
  ];
  const input = { ...base, items: picked };
  assert.deepEqual(buildCards(input, true, 'choose-hidden').cards.map((c) => c.pickedBy), ['modann', '']);
  assert.deepEqual(buildCards(input, true, 'never').cards.map((c) => c.pickedBy), ['', '']);
  assert.equal(buildCards(base, false).cards[0]!.pickedBy, '');
});

test('previewText: the week form shows the cards as plain text, with no links, escapes or footer', () => {
  const two: RenderItem[] = [
    { id: 't3_a', kind: 'post', title: 'Skin [tones] across_two *cameras*', author: 'ana_b', url: 'https://x/a', excerpt: '', note: 'Clear\nanswer', summary: '', by: 'ben', showName: true },
    { id: 't1_b', kind: 'comment', title: 'A question', author: 'cy', url: 'https://x/b', excerpt: '', note: '', summary: 'A line.' },
    { id: 't3_c', kind: 'post', title: 'No note', author: 'di', url: 'https://x/c', excerpt: '', note: '', summary: '' },
  ] as RenderItem[];
  assert.equal(
    previewText({ weekKey: '2026-12-21', intro: 'Posts we liked.', items: two, reminders: 'Free-for-all is Fridays', subredditName: 's' }, false),
    [
      '3 picks from Dec 21 to Dec 27',
      '',
      'Posts we liked.',
      '',
      '1. Post by ana_b, picked by ben',
      'Skin [tones] across_two *cameras*',
      'Mod note: Clear answer',
      '',
      '2. Comment by cy',
      'On: A question',
      'AI summary: A line.',
      '',
      '3. Post by di',
      'No note',
      '',
      'Reminders',
      '- Free-for-all is Fridays',
    ].join('\n'),
  );
  const one = previewText({ weekKey: '2026-12-21', intro: '', items: two.slice(2), reminders: '', subredditName: 's' }, false);
  assert.equal(one, '1 pick from Dec 21 to Dec 27\n\n1. Post by di\nNo note');
});
