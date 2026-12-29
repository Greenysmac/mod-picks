import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MSG,
  addedToast,
  changedLine,
  checkNote,
  droppedToast,
  editPickForm,
  itemLine,
  lastRunLine,
  noPermission,
  noteTooLong,
  optionLabel,
  sentence,
  pickForm,
  postNowForm,
  refusedLine,
  tookOutToast,
  weekForm,
} from './forms.ts';
import type { PostNowInput, WeekFormInput } from './forms.ts';
import type { Item, Pick, PickWithItem } from './config.ts';
import { validateTitle, keyResult } from './validate.ts';
import { nextRunAt } from './week.ts';

const NOW = Date.UTC(2026, 11, 6, 21, 53); // Sun Dec 6
const post: Item = {
  id: 't3_a',
  kind: 'post',
  postId: 't3_a',
  title: 'Matching skin tones across two cameras',
  author: 'someone',
  url: 'https://www.reddit.com/r/c/comments/a/',
  excerpt: '',
};
const comment: Item = {
  id: 't1_b',
  kind: 'comment',
  postId: 't3_a',
  title: 'Is a calibrated monitor worth it?',
  author: 'other',
  url: 'https://www.reddit.com/r/c/comments/a/_/b/',
  excerpt: '',
};
const pk = (item: Item, note = ''): Pick => ({
  id: item.id,
  postId: item.postId,
  note,
  by: 'modpat',
  at: Date.UTC(2026, 11, 2, 17),
  showName: false,
});
const WEEK = { runAt: nextRunAt(NOW), count: 3 };
const OPEN = { kind: 'open', count: 3 } as const;
const live = (item: Item, note = ''): PickWithItem => ({ pick: pk(item, note), item });

const weekInput = (over: Partial<WeekFormInput> = {}): WeekFormInput => ({
  now: NOW,
  live: [live(post, 'note'), live(comment), live({ ...post, id: 't3_c', title: 'Night exteriors' })],
  aiOn: true,
  intro: 'Intro.',
  reminders: '',
  subredditName: 'colorists',
  lastWeek: null,
  weekKey: '2026-11-30',
  ...over,
});

test('Form 1 matches the brief', () => {
  const f = pickForm(post, WEEK);
  assert.equal(f.name, 'pickForm');
  assert.equal(f.form.title, 'Add to mod picks');
  assert.equal(
    f.form.description,
    '"Matching skin tones across two cameras" by u/someone.\nGoes out Mon Dec 7, 9:00am ET.\n22 of 25 spots left.',
  );
  assert.equal(f.form.acceptLabel, 'Add to picks');
  assert.equal(f.form.cancelLabel, 'Cancel');
  assert.equal(f.form.fields.length, 1);
  assert.deepEqual(f.form.fields[0], {
    type: 'paragraph',
    name: 'note',
    label: 'Why this one? (optional)',
    placeholder: 'One sentence for the community',
    helpText: 'Up to 200 characters, shown in the post as written. Left blank, the post shows a one-line AI summary if your team set a Gemini key, otherwise just the title.',
    lineHeight: 3,
    required: false,
    defaultValue: '',
  });
});

test('Form 1 for a comment, and long titles are cut at 80', () => {
  assert.equal(itemLine(comment), 'Comment by u/other on "Is a calibrated monitor worth it?"');
  const long = itemLine({ ...post, title: 'x'.repeat(100) });
  assert.equal(long, `"${'x'.repeat(79)}…" by u/someone`);
});

test('Form 1b matches the brief', () => {
  const f = editPickForm(post, pk(post, 'old note'), OPEN);
  assert.equal(f.name, 'editPickForm');
  assert.equal(f.form.title, 'Already in mod picks');
  assert.equal(
    f.form.description,
    '"Matching skin tones across two cameras" by u/someone.\nPicked by u/modpat on Wed Dec 2.\n22 of 25 spots left.',
  );
  assert.equal(f.form.acceptLabel, 'Save');
  assert.equal(f.form.cancelLabel, 'Cancel');
  assert.deepEqual(f.data, { note: 'old note', drop: false });
  assert.deepEqual(f.form.fields[1], {
    type: 'boolean',
    name: 'drop',
    label: 'Take it out of the picks',
    helpText: "It won't go in the post.",
    defaultValue: false,
  });
});

test('the edit form says the app comment goes too when the pick has one', () => {
  const f = editPickForm(post, { ...pk(post, 'old note'), commentId: 't1_zz' }, OPEN);
  const drop = f.form.fields.find((x) => x.name === 'drop') as unknown as { helpText: string };
  assert.equal(drop.helpText, "Its card comes off the post and the app's comment on it is deleted.");
});

test('Form 2 matches the brief', () => {
  const f = weekForm(weekInput());
  assert.equal(f.name, 'weekForm');
  assert.equal(f.form.title, 'Mod picks: this week');
  assert.equal(
    f.form.description,
    'Posts Mon Dec 7, 9:00am ET. 3 picks so far. 22 of 25 spots left.\nPicks with a mod note: 1. AI will summarize: 2.',
  );
  assert.equal(f.form.acceptLabel, 'Save');
  assert.equal(f.form.cancelLabel, 'Close');
  const [drop, preview] = f.form.fields as any[];
  assert.equal(drop.type, 'select');
  assert.equal(drop.name, 'dropIds');
  assert.equal(drop.multiSelect, true);
  assert.equal(drop.label, 'Take out of these picks');
  assert.equal(
    drop.helpText,
    'Check any you want out. Removed or deleted posts and comments drop out on their own.',
  );
  assert.equal(preview.name, 'preview');
  assert.equal(preview.disabled, true);
  assert.equal(preview.lineHeight, 6);
  assert.equal(preview.label, 'Preview of the post');
  assert.ok(preview.defaultValue.includes('AI summary: (written by AI when the post goes out)'));
  assert.ok(preview.defaultValue.includes('Mod note: note'));
  assert.equal(f.form.fields.length, 2);
});

test('option labels for a post, a comment and a noted pick', () => {
  assert.equal(optionLabel(1, post, false), '1. "Matching skin tones across two cameras" by u/someone');
  assert.equal(optionLabel(2, comment, false), '2. Comment by u/other on "Is a calibrated monitor worth it?"');
  assert.equal(optionLabel(3, post, true), '3. "Matching skin tones across two cameras" by u/someone (note)');
  assert.equal(optionLabel(1, { ...post, title: 'x'.repeat(100) }, false), `1. "${'x'.repeat(59)}…" by u/someone`);
  assert.equal(
    optionLabel(2, { ...comment, title: 'y'.repeat(100) }, false),
    `2. Comment by u/other on "${'y'.repeat(44)}…"`,
  );
  const f = weekForm(weekInput());
  const opts = (f.form.fields[0] as any).options;
  assert.deepEqual(
    opts.map((o: any) => o.value),
    ['2026-11-30|t3_a', '2026-11-30|t1_b', '2026-11-30|t3_c'],
  );
  assert.ok(opts[0].label.endsWith(' (note)'));
});

test('singular and plural counts', () => {
  const one = weekForm(weekInput({ live: [live(post)] }));
  assert.equal(
    one.form.description,
    'Posts Mon Dec 7, 9:00am ET. 1 pick so far. 24 of 25 spots left.\nPicks with a mod note: 0. AI will summarize: 1.',
  );
  assert.equal(addedToast(1), 'Added to mod picks. 24 of 25 spots left.');
  assert.equal(addedToast(25), 'Added to mod picks. All 25 spots are taken.');
  assert.equal(droppedToast(3), 'Taken out. 22 of 25 spots left.');
  assert.equal(droppedToast(1, true), 'Taken out of the post. It has 1 pick now.');
  assert.equal(droppedToast(0, true), 'Taken out of the post. It has no picks now.');
  assert.equal(tookOutToast({ out: 2, gone: 0, refused: 0, left: 2 }), 'Took out 2. 23 of 25 spots left.');
  assert.equal(tookOutToast({ out: 1, gone: 0, refused: 0, left: 1, posted: true }), 'Took out 1. The post has 1 pick now.');
  assert.equal(tookOutToast({ out: 0, gone: 2, refused: 1, left: 0 }), "Those 2 picks were already out. 1 is someone else's pick and needs the Posts permission to take out. 25 of 25 spots left.");
});

test('AI-off wording', () => {
  const off2 = weekForm(weekInput({ aiOn: false }));
  assert.equal(
    off2.form.description.split('\n')[1],
    'No AI summaries (turned off, or no Gemini key): 2 picks without a note will show the title only.',
  );
  const off1 = weekForm(weekInput({ aiOn: false, live: [live(post)] }));
  assert.equal(
    off1.form.description.split('\n')[1],
    'No AI summaries (turned off, or no Gemini key): 1 pick without a note will show the title only.',
  );
  const allNoted = weekForm(weekInput({ aiOn: false, live: [live(post, 'n'), live(comment, 'm')] }));
  assert.equal(allNoted.form.description.split('\n')[1], 'Picks with a mod note: 2.');
  const preview = (off2.form.fields[1] as any).defaultValue as string;
  assert.ok(!preview.includes('AI summary'));
});

test('empty week', () => {
  const f = weekForm(weekInput({ live: [] }));
  assert.equal(f.form.description, 'No picks yet. Use Add to mod picks on any post or comment. 25 of 25 spots left.');
  assert.deepEqual(f.form.fields, []);
  assert.equal(f.form.acceptLabel, 'Close');
});

test('the three last-run lines', () => {
  const run = (rec: any) => weekForm(weekInput({ lastWeek: rec })).form.description.split('\n').pop();
  assert.equal(run({ outcome: 'unpinned' }), "Last week's post went up, but Reddit didn't pin it.");
  assert.equal(
    weekForm(weekInput({ live: [], lastWeek: { outcome: 'empty' } })).form.description,
    'No picks yet. Use Add to mod picks on any post or comment. 25 of 25 spots left.\nNo picks last week, so nothing posted Mon Nov 30.',
  );
  assert.equal(
    run({ outcome: 'failed', reason: 'Reddit is down' }),
    "Monday's post failed: Reddit is down. Picks are kept and join the next post.",
  );
  assert.equal(run({ outcome: 'posted', postId: 't3_z' }), 'Picks with a mod note: 1. AI will summarize: 2.');
});

test('the 200-character rule', () => {
  assert.deepEqual(checkNote('  a\nb  '), { note: 'a b', tooLong: false });
  assert.equal(checkNote('x'.repeat(200)).tooLong, false);
  const long = checkNote('x'.repeat(245));
  assert.equal(long.tooLong, true);
  assert.equal(noteTooLong(long.note.length), "Keep the note to 200 characters. You're at 245.");
  assert.deepEqual(checkNote(undefined), { note: '', tooLong: false });
});

test('title validation', () => {
  assert.deepEqual(validateTitle('   '), { success: false, error: "The title can't be empty." });
  assert.deepEqual(validateTitle(undefined), { success: false, error: "The title can't be empty." });
  assert.deepEqual(validateTitle('Picks ({week})'), { success: true });
  assert.deepEqual(validateTitle('x'.repeat(300)), { success: true });
  assert.deepEqual(validateTitle('x'.repeat(301)), { success: false, error: 'Reddit titles stop at 300 characters.' });
  // {week} grows to 27 characters, so 6 + 273 fits only without it
  assert.equal(validateTitle('{week}' + 'x'.repeat(273)).success, true);
  assert.equal(validateTitle('{week}' + 'x'.repeat(274)).success, false);
});

test('key validation messages', () => {
  assert.deepEqual(keyResult('ok'), { success: true });
  assert.deepEqual(keyResult('rejected'), {
    success: false,
    error: "Gemini didn't accept this key. Check it was copied whole, then save again.",
  });
  assert.deepEqual(keyResult('model'), {
    success: false,
    error: "This key can't use the model you picked. Pick the other model or use a different key.",
  });
  assert.deepEqual(keyResult('unreachable'), {
    success: false,
    error: "Couldn't reach Gemini to check the key. Save again in a minute, or leave the key blank.",
  });
});

test('full week says so on the first line', () => {
  const many = Array.from({ length: 25 }, (_, i) => live({ ...post, id: `t3_${i}` }));
  assert.ok(weekForm(weekInput({ live: many })).form.description.startsWith('Posts Mon Dec 7, 9:00am ET. 25 picks so far. All 25 spots are taken.\n'));
  assert.ok(weekForm(weekInput({ live: many.slice(0, 24) })).form.description.includes('24 picks so far. 1 of 25 spots left.\n'));
});

test('removed while editing has its own message', () => {
  assert.equal(
    MSG.removedWhileEditing,
    'This one was removed while the form was open. It drops out of the picks on its own.',
  );
});

test('pick form: the name field follows the team setting and its default', () => {
  const hidden = pickForm(post, WEEK, '', { mode: 'choose-hidden' });
  const f = hidden.form.fields[1] as any;
  assert.equal(f.name, 'showName');
  assert.equal(f.label, 'Show my name on this pick');
  assert.equal(f.helpText, 'On: the card says "picked by" and your username, with no u/, so no one is notified. Off: only other mods can see you picked it.');
  assert.equal(f.defaultValue, false);
  assert.deepEqual(hidden.data, { note: '', showName: false });
  assert.equal((pickForm(post, WEEK, '', { mode: 'choose-shown' }).form.fields[1] as any).defaultValue, true);
  assert.equal((pickForm(post, WEEK, '', { mode: 'choose-shown', showName: false }).form.fields[1] as any).defaultValue, false);
  assert.equal(pickForm(post, WEEK, '', { mode: 'never' }).form.fields.length, 1);
});

test('edit form: name field only for the pick\'s own mod, never when names are off', () => {
  const own = editPickForm(post, pk(post), OPEN, 'old', { mode: 'choose-hidden', editor: 'ModPat' });
  assert.deepEqual(own.form.fields.map((x) => x.name), ['note', 'showName', 'drop']);
  assert.deepEqual(own.data, { note: 'old', showName: false, drop: false });
  const other = editPickForm(post, pk(post), OPEN, 'old', { mode: 'choose-hidden', editor: 'someoneelse' });
  assert.deepEqual(other.form.fields.map((x) => x.name), ['note', 'drop']);
  const never = editPickForm(post, pk(post), OPEN, 'old', { mode: 'never', editor: 'modpat' });
  assert.deepEqual(never.form.fields.map((x) => x.name), ['note', 'drop']);
});

test('changed line shows only for an edited pick, in the description and on its own line', () => {
  assert.equal(changedLine(pk(post)), '');
  const edited = { ...pk(post), editedBy: 'otherMod', editedAt: Date.UTC(2026, 11, 3, 17) };
  assert.equal(changedLine(edited), 'Changed by u/otherMod on Thu Dec 3.');
  const f = editPickForm(post, edited, OPEN);
  assert.ok(f.form.description.endsWith('\nChanged by u/otherMod on Thu Dec 3.\n22 of 25 spots left.'));
  assert.equal(f.form.description.split('\n').length, 4);
});

test('new messages', () => {
  assert.equal(noPermission('modann'), "u/modann picked this. Changing someone else's pick needs the Posts permission.");
});

test('the week form says in one line how many picks from a week that did not post are waiting', () => {
  const one = weekForm(weekInput({ waiting: 1 }));
  assert.ok(
    one.form.description
      .split('\n')
      .includes('1 pick from an earlier week is waiting. It joins the next post that has room.'),
  );
  const three = weekForm(weekInput({ waiting: 3 }));
  assert.ok(
    three.form.description
      .split('\n')
      .includes('3 picks from earlier weeks are waiting. They join the next post that has room.'),
  );
  assert.ok(!weekForm(weekInput()).form.description.includes('waiting'));
});

test('week form offers only the picks this mod may take out, and keeps their numbers', () => {
  const mine = { ...live(comment), pick: { ...pk(comment), by: 'me' } };
  const f = weekForm(weekInput({ live: [live(post, 'note'), mine], canDrop: (by) => by === 'me' }));
  const drop = f.form.fields.find((x) => x.name === 'dropIds') as unknown as { options: { label: string; value: string }[] };
  assert.deepEqual(drop.options.map((o) => o.value), ['2026-11-30|t1_b']);
  assert.match(drop.options[0]!.label, /^2\. /);
  assert.ok(f.form.fields.some((x) => x.name === 'preview'));
});

test('week form has no drop list when this mod may take out none', () => {
  const f = weekForm(weekInput({ canDrop: () => false }));
  assert.equal(f.form.fields.find((x) => x.name === 'dropIds'), undefined);
  assert.ok(f.form.fields.some((x) => x.name === 'preview'));
});

test('refused drops are explained in one line', () => {
  assert.equal(refusedLine(1), "1 is someone else's pick and needs the Posts permission to take out.");
  assert.equal(refusedLine(3), "3 are other mods' picks and need the Posts permission to take out.");
});

test('the item line always ends as one sentence', () => {
  assert.equal(sentence('"A title" by u/someone'), '"A title" by u/someone.');
  assert.equal(sentence('Comment by u/x on "Is it worth it?"'), 'Comment by u/x on "Is it worth it?"');
  assert.equal(sentence('Comment by u/x on "Night exteriors"'), 'Comment by u/x on "Night exteriors."');
});

test('a form reopened with a note over the limit says so in its first line', () => {
  const long = 'x'.repeat(212);
  const first = (f: { form: { description: string } }) => f.form.description.split('\n')[0];
  assert.equal(first(pickForm(post, WEEK, long)), "Keep the note to 200 characters. You're at 212.");
  assert.equal(first(editPickForm(post, pk(post, 'old'), OPEN, long)), "Keep the note to 200 characters. You're at 212.");
  assert.doesNotMatch(pickForm(post, WEEK, 'x'.repeat(200)).form.description, /Keep the note/);
});

test("the edit form says where the pick is: an earlier week's post, or still waiting", () => {
  const posted = editPickForm(post, pk(post), { kind: 'posted', week: 'Nov 23 to Nov 29' });
  assert.match(posted.form.description, /\nIn the Nov 23 to Nov 29 post\. Saving updates it\.$/);
  const drop = posted.form.fields.at(-1)!;
  assert.equal(drop.label, 'Take this pick out of the post');
  assert.equal(drop.helpText, 'Its card comes off the post.');
  const waiting = editPickForm(post, pk(post), { kind: 'waiting', week: 'Nov 23 to Nov 29' });
  assert.match(waiting.form.description, /\nPicked for the Nov 23 to Nov 29 post, which didn't go out\. It joins the next post with room\.$/);
});

test("the week form after Post now: next week's title, date and count", () => {
  const f = weekForm(weekInput({ weekKey: '2026-12-07' })).form;
  assert.equal(f.title, 'Mod picks: next week');
  assert.doesNotMatch(weekForm(weekInput({ weekKey: '2026-12-07', lastWeek: { outcome: 'failed', reason: 'x' } })).form.description, /failed/);
  assert.match(f.description, /^This week's post is up\.\nPosts Mon Dec 14, 9:00am ET\. 3 picks so far\./);
});

test('a failed Monday says when the app tries again, until it has', () => {
  const rec = { outcome: 'failed', reason: 'Reddit refused the post' };
  const at = Date.UTC(2026, 10, 30, 14, 20);
  assert.equal(
    lastRunLine(at, rec),
    "Monday's post failed: Reddit refused the post. The app tries once more Mon Nov 30, 10:00am ET.",
  );
  assert.doesNotMatch(lastRunLine(at + 3600_000, rec)!, /once more/);
  assert.doesNotMatch(lastRunLine(at, rec, true)!, /once more/);
});

const postNow = (over: Partial<PostNowInput> = {}): PostNowInput => ({
  ...weekInput(), title: 'Mod picks (Nov 30 to Dec 2)', through: '2026-12-02', comments: true,
  pin: { slot: 2, takesLast: false, replaces: null }, ...over,
});

test('Post now: the confirm form says what goes up, where it is pinned and who hears about it', () => {
  const f = postNowForm(postNow());
  assert.equal(f.form.title, 'Post mod picks now?');
  assert.equal(f.form.acceptLabel, 'Post now');
  assert.equal(
    f.form.description,
    "Posts 3 picks to r/colorists as \"Mod picks (Nov 30 to Dec 2).\"\nPins in the second spot.\nThe app comments on each pick, and Reddit notifies the authors.\nOne post a week: new picks go in next week's post.\nIt can take half a minute.",
  );
  assert.match(f.form.fields[0]!.defaultValue as string, /^3 picks from Nov 30 to Dec 2/);
  const pinLine = (pin: PostNowInput['pin']) => postNowForm(postNow({ pin })).form.description.split('\n')[1];
  assert.equal(pinLine({ slot: 1, takesLast: true, replaces: null }), "Takes the last picks post's pinned spot.");
  assert.equal(pinLine({ slot: 1, takesLast: false, replaces: 'Welcome' }), 'Pins in the first spot, replacing "Welcome."');
  assert.equal(pinLine(null), "Couldn't check the pinned posts. This may unpin one, or go up unpinned.");
  assert.doesNotMatch(postNowForm(postNow({ comments: false })).form.description, /notifies/);
  assert.match(postNowForm(postNow({ comments: false, creditAuthors: true })).form.description, /\nReddit notifies the authors\./);
});
