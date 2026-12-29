import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderBody, renderTitle, secondLine } from './render.ts';
import type { RenderItem } from './render.ts';

const items: RenderItem[] = [
  {
    id: 't3_abc123',
    kind: 'post',
    postId: 't3_abc123',
    title: 'Matching skin tones across two cameras',
    author: 'someone',
    url: 'https://www.reddit.com/r/colorists/comments/abc123/',
    excerpt: '',
    note: "Best walkthrough of a CST workflow we've seen this year.",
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
    summary: 'Explains why a $300 probe beats eyeballing a consumer display.',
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

const SAMPLE = `Mod picks, Nov 30 to Dec 6.

Posts and comments the mod team liked last week.

1. **[Matching skin tones across two cameras](https://www.reddit.com/r/colorists/comments/abc123/)** by u/someone
   Mod note: Best walkthrough of a CST workflow we've seen this year.
2. **[Comment by u/other](https://www.reddit.com/r/colorists/comments/abc123/_/def456/)** on "Is a calibrated monitor worth it?"
   AI summary: Explains why a $300 probe beats eyeballing a consumer display.
3. **[Grading night exteriors](https://www.reddit.com/r/colorists/comments/ghi789/)** by u/third

**Reminders**

- Free-for-all is Fridays
- Contest closes Dec 15

---
^(Lines marked AI summary are written by AI. Picked by the r/colorists mod team with the Mod picks from last week app.)`;

const base = {
  weekKey: '2026-11-30',
  intro: 'Posts and comments the mod team liked last week.',
  items,
  reminders: 'Free-for-all is Fridays; Contest closes Dec 15',
  subredditName: 'colorists',
};

test("the brief's sample post, apart from the hard breaks", () => {
  const out = renderBody(base, true);
  assert.equal(out.replace(/ {2}\n/g, '\n'), SAMPLE);
});

test('hard breaks: two spaces end a line that has a second line', () => {
  const out = renderBody(base, true).split('\n');
  assert.ok(out[4]!.endsWith('by u/someone  '));
  assert.ok(out[5]!.startsWith('   Mod note:'));
  assert.ok(!out[8]!.endsWith(' '));
});

test('plain-name credit', () => {
  const out = renderBody(base, false);
  assert.ok(out.includes('** by someone'));
  assert.ok(out.includes('[Comment by other]'));
  assert.ok(!out.includes('u/someone'));
});

test('blank intro leaves the line out', () => {
  const out = renderBody({ ...base, intro: '  ' }, true);
  assert.ok(out.startsWith('Mod picks, Nov 30 to Dec 6.\n\n1. **['));
});

test('blank reminders and "a; ; b"', () => {
  assert.ok(!renderBody({ ...base, reminders: '' }, true).includes('Reminders'));
  assert.ok(!renderBody({ ...base, reminders: ' ; ; ' }, true).includes('Reminders'));
  const out = renderBody({ ...base, reminders: 'a; ; b' }, true);
  assert.ok(out.includes('**Reminders**\n\n- a\n- b\n\n---'));
});

test('title escaping', () => {
  const t: RenderItem = { ...items[2]!, title: 'a_b *c* [d] `e` \\f' };
  const out = renderBody({ ...base, items: [t] }, true);
  assert.ok(out.includes('**[a\\_b \\*c\\* \\[d\\] \\`e\\` \\\\f]('));
});

test('renumbering after a drop', () => {
  const out = renderBody({ ...base, items: [items[0]!, items[2]!] }, true);
  assert.ok(out.includes('\n2. **[Grading night exteriors]'));
  assert.ok(!out.includes('3. '));
});

test('secondLine order: note, then summary, then none', () => {
  assert.equal(secondLine({ note: 'n', summary: 's' }), 'Mod note: n');
  assert.equal(secondLine({ note: '', summary: 's' }), 'AI summary: s');
  assert.equal(secondLine({ note: '  ', summary: ' ' }), null);
});

test('a mod note keeps the words and collapses newlines', () => {
  assert.equal(secondLine({ note: 'one\ntwo\n\nthree', summary: '' }), 'Mod note: one two three');
});

test('a title with no {week} is the same every week', () => {
  assert.equal(renderTitle('Weekly picks', '2026-11-30'), 'Weekly picks');
});

test('{week} is replaced everywhere', () => {
  assert.equal(
    renderTitle('Picks ({week}) / {week}', '2026-11-30'),
    'Picks (Nov 30 to Dec 6) / Nov 30 to Dec 6',
  );
});

test('a 300-character cut', () => {
  const out = renderTitle('x'.repeat(400), '2026-11-30');
  assert.equal(out.length, 300);
  assert.ok(out.endsWith('…'));
  assert.equal(renderTitle('y'.repeat(300), '2026-11-30').length, 300);
});

test('no Summary line: the footer does not mention AI', () => {
  const body = renderBody({ ...base, items: [{ ...items[0]!, summary: '' }, { ...items[2]!, summary: '' }] });
  assert.ok(!body.includes('written by AI'));
  assert.ok(body.endsWith('mod team with the Mod picks from last week app.)'));
});

test('the fallback opens with the week, and labels summaries AI summary', () => {
  const out = renderBody(base, true);
  assert.ok(out.startsWith('Mod picks, Nov 30 to Dec 6.\n\n'));
  assert.ok(out.includes('   AI summary: Explains'));
  assert.ok(!/(^|\n)\s*Summary:/.test(out));
  assert.ok(out.includes('Lines marked AI summary are written by AI.'));
  const crossing = renderBody({ ...base, weekKey: '2026-12-28' }, true);
  assert.ok(crossing.startsWith('Mod picks, Dec 28, 2026 to Jan 3, 2027.'));
});

test('text fallback adds ", picked by name" with no u/, and nothing when hidden or never', () => {
  const picked: RenderItem[] = [
    { ...items[0]!, by: 'modann', showName: true },
    { ...items[1]!, by: 'sam', showName: true },
    { ...items[2]!, by: 'kim', showName: false },
  ];
  const out = renderBody({ ...base, items: picked }, false, 'choose-hidden').split('\n');
  assert.ok(out.some((l) => l.startsWith('1. ') && l.includes(', picked by modann')));
  assert.ok(out.some((l) => l.startsWith('2. **[Comment by') && l.includes('", picked by sam')));
  assert.ok(!out.some((l) => l.startsWith('3. ') && l.includes('picked by')));
  assert.ok(!renderBody({ ...base, items: picked }, false, 'never').includes('picked by'));
  assert.ok(!renderBody({ ...base, items: picked }, true).includes('u/modann'));
});
