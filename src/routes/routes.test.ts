import '../testing/setup.ts';
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { addComment, addPost, context, reset, site, stored } from '../testing/fakeDevvit.ts';

// Every button and scheduled job, pressed through its real route against an in-memory Reddit.
const { default: api } = await import('./api.ts');
const { default: forms } = await import('./forms.ts');
const { default: menu } = await import('./menu.ts');
const { default: scheduler } = await import('./scheduler.ts');
const { default: settingsRoutes } = await import('./settings.ts');
const { default: triggers } = await import('./triggers.ts');

const app = new Hono();
app.route('/api', api);
app.route('/internal/menu', menu);
app.route('/internal/form', forms);
app.route('/internal/scheduler', scheduler);
app.route('/internal/settings', settingsRoutes);
app.route('/internal/triggers', triggers);

const DAY = 24 * 3600 * 1000;
const WED = Date.UTC(2026, 11, 30, 17); // Wed Dec 30, noon ET; its week posts Mon Jan 4
const MON = Date.UTC(2027, 0, 4, 14, 0, 2);
const WK = '2026-12-28';

mock.method(console, 'error', () => {});
mock.method(console, 'log', () => {});
mock.timers.enable({ apis: ['Date'], now: WED });
beforeEach(() => {
  reset();
  mock.timers.setTime(WED);
  addPost('t3_a', { title: 'Matching skin tones', authorName: 'someone' });
  addPost('t3_b', { title: 'Night exteriors', authorName: 'other' });
  addComment('t1_c', 't3_b', { authorName: 'helper' });
});

const as = (name: 'ann' | 'ben' | 'reader') => void (context.userId = `t2_${name}`);
async function call(path: string, body: unknown = {}, method = 'POST'): Promise<any> {
  const res = await app.request(path, method === 'GET' ? {} : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  return { status: res.status, ...((await res.json()) as object) };
}
const open = (targetId: string) => call('/internal/menu/pick', { location: 'post', targetId });
const send = (body: object) => call('/internal/form/pick-submit', body);
async function pick(id: string, note = '', extra: object = {}): Promise<any> {
  await open(id);
  return send({ note, ...extra });
}
const week = () => call('/internal/menu/week');
const monday = () => call('/internal/scheduler/weekly');
const text = (r: any) => r.showToast?.text;
const field = (r: any, name: string) => r.showForm.form.fields.find((f: any) => f.name === name);
const madePosts = () => site.writes.filter((w) => w.startsWith('post '));

test('pick a post: form, then toast, then it is in the week form with its note', async () => {
  const form = await open('t3_a');
  assert.equal(form.showForm.name, 'pickForm');
  assert.equal(form.showForm.form.description, '"Matching skin tones" by u/someone.\nGoes out Mon Jan 4, 9:00am ET.\n25 of 25 spots left.');
  const done = await send({ note: ' Great \n breakdown ' });
  assert.deepEqual(done.showToast, { text: 'Added to mod picks. 24 of 25 spots left.', appearance: 'success' });
  const w = await week();
  assert.match(field(w, 'preview').defaultValue, /Mod note: Great breakdown/);
  assert.deepEqual(site.writes, [], 'picking writes nothing on Reddit');
});

test('pick a comment, then open it again: the edit form has the note', async () => {
  await pick('t1_c', 'Clear answer');
  const again = await open('t1_c');
  assert.equal(again.showForm.name, 'editPickForm');
  assert.equal(field(again, 'note').defaultValue, 'Clear answer', 'the field itself carries the note: Reddit ignores data for it');
});

test('removed, deleted and unreadable targets are refused, and so is the picks post itself', async () => {
  addPost('t3_gone', { removed: true });
  assert.equal(text(await open('t3_gone')), "This one is removed or deleted, so it can't be a pick.");
  await pick('t3_a');
  mock.timers.setTime(MON);
  await monday();
  assert.equal(text(await open('t3_week1')), "That's the picks post itself.");
});

test('a note over 200 characters comes back with the words kept', async () => {
  const long = 'x'.repeat(230);
  const r = await pick('t3_a', long, { showName: true });
  assert.equal(text(r), "Keep the note to 200 characters. You're at 230.");
  assert.equal(field(r, 'note').defaultValue, long);
  assert.equal(r.showForm.data.showName, true);
  assert.equal((await send({ note: 'short' })).showToast.appearance, 'success');
});

test('two mods pick the same post at once: the first pick stays and the second mod is told', async () => {
  await open('t3_a');
  as('ben');
  await open('t3_a');
  await send({ note: 'From ben' });
  as('ann');
  const r = await send({ note: 'From ann' });
  assert.deepEqual(r.showToast, { text: "u/ben picked this first, so your note wasn't saved. Pick it again to edit theirs.", appearance: 'neutral' });
  assert.match(field(await week(), 'preview').defaultValue, /From ben/);
});

test('the second mod without the Posts permission is not told to edit it', async () => {
  as('ben');
  await open('t3_a');
  as('ann');
  await pick('t3_a', 'From ann');
  as('ben');
  assert.equal(text(await send({ note: 'From ben' })), "u/ann picked this first, so your note wasn't saved.");
});

test('a double tap on Add answers without a false alarm', async () => {
  await open('t3_a');
  await send({ note: 'n' });
  assert.equal(text(await send({ note: 'n' })), 'That form was already sent or timed out. Open Add to mod picks to check.');
});

test('the 26th pick is refused', async () => {
  for (let i = 0; i < 25; i++) {
    addPost(`t3_n${i}`);
    await pick(`t3_n${i}`);
  }
  assert.equal(text(await open('t3_a')), 'All 25 spots are taken. Take one out in Mod picks: this week.');
  assert.match((await week()).showForm.form.description, /25 picks so far\. All 25 spots are taken\./);
});

test('edit form: save a note, take it out, save after it went, and no permission', async () => {
  await pick('t3_a', 'one');
  await open('t3_a');
  assert.deepEqual((await call('/internal/form/edit-submit', { note: 'two', drop: false })).showToast, { text: 'Pick updated.', appearance: 'success' });
  as('ben');
  assert.match(text(await open('t3_a')), /^u\/ann picked this\./);
  as('ann');
  await open('t3_a');
  assert.deepEqual((await call('/internal/form/edit-submit', { note: 'two', drop: true })).showToast, { text: 'Taken out. 25 of 25 spots left.', appearance: 'success' });
  await pick('t3_a', 'back');
  await open('t3_a');
  const w = await week();
  await call('/internal/form/week-submit', { dropIds: [field(w, 'dropIds').options[0].value] });
  assert.equal(text(await call('/internal/form/edit-submit', { note: 'late' })), "This one isn't in the picks anymore. Use Add to mod picks to add it again.");
});

test('week form: an empty week, and Close', async () => {
  const w = await week();
  assert.equal(w.showForm.form.description, 'No picks yet. Use Add to mod picks on any post or comment. 25 of 25 spots left.');
  assert.equal(w.showForm.form.acceptLabel, 'Close');
  assert.equal(text(await call('/internal/form/week-submit', {})), 'No changes.');
});

test('two mods take out the same pick: the second is told it was already out', async () => {
  await pick('t3_a');
  await pick('t3_b');
  await pick('t1_c');
  const w = await week();
  const [a, b] = field(w, 'dropIds').options.map((o: any) => o.value);
  await call('/internal/form/week-submit', { dropIds: [a] });
  const r = await call('/internal/form/week-submit', { dropIds: [a, b] });
  assert.deepEqual(r.showToast, { text: 'Took out 1, and 1 was already out. 24 of 25 spots left.', appearance: 'success' });
  assert.equal(text(await call('/internal/form/week-submit', { dropIds: [a] })), 'That pick was already out. 24 of 25 spots left.');
});

test('a week form left open over Monday still takes its pick out of the published post, in one update', async () => {
  await pick('t3_a');
  await pick('t3_b');
  await pick('t1_c');
  const values = field(await week(), 'dropIds').options.map((o: any) => o.value);
  mock.timers.setTime(MON);
  await monday();
  site.writes = [];
  mock.timers.setTime(MON + 60_000);
  const r = await call('/internal/form/week-submit', { dropIds: values.slice(0, 2) });
  assert.equal(text(r), 'Took out 2. The post has 1 pick now.');
  assert.equal(site.writes.filter((x) => x === 'update t3_week1').length, 1);
  assert.equal(site.writes.filter((x) => x.startsWith('delete t1_app')).length, 2);
  assert.doesNotMatch(site.posts.get('t3_week1')!.text, /Matching skin tones/);
});

test('someone who is not a mod can change nothing, even by calling the forms', async () => {
  await pick('t3_a', 'n');
  await open('t3_b');
  await open('t3_a');
  site.mods.delete('ann');
  for (const [path, body] of [
    ['/internal/form/pick-submit', { note: 'x' }],
    ['/internal/form/edit-submit', { note: 'x', drop: true }],
    ['/internal/form/week-submit', { dropIds: ['t3_a'] }],
    ['/internal/form/post-now-submit', {}],
  ] as const) {
    assert.equal(text(await call(path, body)), 'Only mods can change picks.');
  }
  context.postId = 't3_a';
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', drop: true })).status, 403);
  assert.deepEqual(site.writes, []);
});

test('Monday: one post, pinned, distinguished, one comment per pick, and a second run adds nothing', async () => {
  await pick('t3_a', 'Note');
  await pick('t1_c');
  mock.timers.setTime(MON);
  await monday();
  assert.deepEqual(site.writes, [
    'post t3_week1', 'distinguish t3_week1', 'pin t3_week1 2',
    'comment t1_app2 on t3_a', 'distinguish t1_app2', 'comment t1_app3 on t1_c', 'distinguish t1_app3',
  ]);
  assert.equal(site.posts.get('t3_week1')!.title, 'Mod picks (Dec 28, 2026 to Jan 3, 2027)');
  await call('/internal/scheduler/retry', { data: { attempt: 2 } });
  await monday();
  assert.equal(madePosts().length, 1);
});

test('Monday with no picks posts nothing', async () => {
  mock.timers.setTime(MON);
  await monday();
  assert.deepEqual(site.writes, []);
  mock.timers.setTime(MON + DAY);
  assert.match((await week()).showForm.form.description, /No picks last week, so nothing posted Mon Jan 4\./);
});

// Pins, by the rules in the README. The fake Reddit moves the next pin up when one is taken off.
test("last week's post is pinned first over Welcome: the new one takes its spot and Welcome stays second", async () => {
  await pick('t3_a');
  mock.timers.setTime(MON);
  await monday();
  addPost('t3_welcome', { stickied: true });
  assert.deepEqual(site.pins, ['t3_week1', 't3_welcome']);
  mock.timers.setTime(MON + DAY);
  await pick('t3_b');
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  const next = madePosts()[1]!.slice(5);
  assert.deepEqual(site.pins, [next, 't3_welcome']);
});

test("last week's post is no longer pinned: the new one takes the spot in the settings", async () => {
  for (const [slot, want] of [['second', ['t3_welcome', 't3_week1']], ['first', ['t3_week1', 't3_feedback']]] as const) {
    reset();
    addPost('t3_a');
    addPost('t3_welcome', { stickied: true });
    addPost('t3_feedback', { stickied: true });
    site.settings.pinSlot = [slot];
    mock.timers.setTime(WED);
    await pick('t3_a');
    mock.timers.setTime(MON);
    await monday();
    assert.deepEqual(site.pins, want);
  }
});

test('the pinned posts cannot be read: the post goes up unpinned and nobody loses a pin', async () => {
  addPost('t3_welcome', { stickied: true });
  await pick('t3_a');
  mock.timers.setTime(MON);
  site.broken.add('getHotPosts');
  await monday();
  assert.deepEqual(site.pins, ['t3_welcome']);
  assert.match((await week()).showForm.form.description, /went up, but Reddit didn't pin it/);
});

const postNow = () => call('/internal/menu/post-now');
const sendNow = () => call('/internal/form/post-now-submit');

test('Post now midweek: preview, one pinned post, comments, and Monday does not post again', async () => {
  addPost('t3_welcome', { stickied: true });
  addPost('t3_feedback', { stickied: true });
  assert.equal(text(await postNow()), "No picks yet, so there's nothing to post.");
  await pick('t3_a', 'Note');
  const f = (await postNow()).showForm;
  assert.equal(f.name, 'postNowForm');
  assert.match(f.form.description, /^Posts 1 pick to r\/colorists as "Mod picks \(Dec 28 to Dec 30\)\."\nPins in the second spot, replacing "Title of t3_feedback\."/);
  assert.equal(site.writes.length, 0, 'opening the form writes nothing');
  assert.deepEqual((await sendNow()).showToast, { text: "Posted and pinned. New picks go in next week's post.", appearance: 'success' });
  assert.deepEqual(site.pins, ['t3_welcome', 't3_week1']);
  assert.equal(site.writes.filter((w) => w.startsWith('comment')).length, 1);
  assert.equal(text(await postNow()), "This week's post is already up. New picks go in next week's post.");
  assert.equal(text(await sendNow()), "This week's post is already up. New picks go in next week's post.");

  // A pick made after it goes out joins next week's post, and is not lost.
  const form = await open('t3_b');
  assert.match(form.showForm.form.description, /Goes out Mon Jan 11, 9:00am ET\.\n25 of 25 spots left\./);
  await send({ note: 'Later' });
  assert.equal((await week()).showForm.form.title, 'Mod picks: next week');
  mock.timers.setTime(MON);
  await monday();
  assert.equal(madePosts().length, 1);
  assert.equal((await week()).showForm.form.title, 'Mod picks: this week');
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  assert.equal(madePosts().length, 2);
  const second = site.posts.get(madePosts()[1]!.slice(5))!;
  assert.match(second.text, /Night exteriors/);
  assert.doesNotMatch(second.text, /Matching skin tones/);
  assert.deepEqual(site.pins, ['t3_welcome', second.id]);
});

test('Post now keeps its dates when the post is edited later', async () => {
  await pick('t3_a', 'one');
  await sendNow();
  mock.timers.setTime(MON + DAY);
  context.postId = 't3_week1';
  await call('/api/picks/edit', { pickId: 't3_a', note: 'two' });
  assert.match(site.posts.get('t3_week1')!.text, /^Mod picks, Dec 28 to Dec 30\.[\s\S]*two/);
});

test('Post now needs the Posts permission', async () => {
  await pick('t3_a');
  as('ben');
  assert.equal(text(await postNow()), 'Posting the picks needs the Posts permission.');
  assert.equal(text(await sendNow()), 'Posting the picks needs the Posts permission.');
  assert.deepEqual(site.writes, []);
});

test('Post now works with Monday posts off, takes the waiting picks along, and leaves the comments', async () => {
  site.settings.postMondays = false;
  await pick('t3_a');
  mock.timers.setTime(MON);
  await monday();
  mock.timers.setTime(MON + DAY);
  await pick('t3_b');
  assert.match((await postNow()).showForm.form.description, /^Posts 2 picks/);
  await sendNow();
  assert.match(site.posts.get('t3_week1')!.text, /Matching skin tones[\s\S]*Night exteriors/);
  assert.equal(site.writes.filter((w) => w.startsWith('comment')).length, 2);
});

test('Post now after a refused Monday: the picks go up once, and the booked second try adds nothing', async () => {
  await pick('t3_a');
  mock.timers.setTime(MON);
  site.broken.add('submitCustomPost');
  await monday();
  mock.timers.setTime(MON + 600_000);
  assert.equal(text(await sendNow()), "The post didn't go through. Picks are kept. Check the subreddit, then try again.");
  site.broken.clear();
  await sendNow();
  mock.timers.setTime(MON + 3600_000);
  await call('/internal/scheduler/retry', { data: { attempt: 2 } });
  assert.equal(madePosts().length, 1);
  assert.equal(site.posts.get('t3_week1')!.title, 'Mod picks (Dec 28, 2026 to Jan 3, 2027)', "it is last week's post");
  // It stood in for the Monday that failed, so the next Monday still posts.
  await pick('t3_b');
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  assert.equal(madePosts().length, 2);
});

test('a slow Post now: the job that leaves the other comments never puts up a post', async () => {
  for (let i = 0; i < 25; i++) {
    addPost(`t3_n${i}`);
    await pick(`t3_n${i}`);
  }
  site.settings.postMondays = false;
  mock.timers.setTime(MON);
  await monday(); // 25 picks now wait in last week
  const at = MON + 2 * DAY;
  mock.timers.setTime(at);
  await pick('t3_a');
  site.settings.postMondays = true;
  site.before.set('submitComment', async () => mock.timers.setTime(at + 19_000));
  await sendNow();
  const job = site.jobs.at(-1)!;
  assert.equal(job.data.updateOnly, true);
  mock.timers.setTime(+job.runAt);
  await call('/internal/scheduler/retry', { data: job.data });
  assert.equal(madePosts().length, 1);
  assert.equal(site.writes.filter((w) => w.startsWith('comment')).length, 25);
});

test('Post now again after a mod deleted the post puts up a new one', async () => {
  await pick('t3_a');
  await sendNow();
  site.posts.get('t3_week1')!.removed = true;
  assert.equal(text(await sendNow()), "Posted and pinned. New picks go in next week's post.");
  assert.equal(madePosts().length, 2);
});

test('something picked in an earlier week opens that pick: the post is edited, not doubled', async () => {
  await pick('t3_a', 'one');
  mock.timers.setTime(MON);
  await monday();
  mock.timers.setTime(MON + 2 * DAY);
  const f = await open('t3_a');
  assert.equal(f.showForm.name, 'editPickForm');
  assert.match(f.showForm.form.description, /In the Dec 28, 2026 to Jan 3, 2027 post\. Saving updates it\./);
  assert.equal(text(await call('/internal/form/edit-submit', { note: 'two', drop: false })), 'Pick updated.');
  assert.match(site.posts.get('t3_week1')!.text, /two/);
  await open('t3_a');
  assert.equal(text(await call('/internal/form/edit-submit', { note: 'two', drop: true })), 'Taken out of the post. It has no picks now.');
  assert.equal((await open('t3_a')).showForm.name, 'pickForm');
});

test('a pick for next week whose author deletes it is forgotten too', async () => {
  await pick('t3_a');
  await sendNow();
  await pick('t3_b');
  site.posts.get('t3_b')!.removed = true;
  await call('/internal/triggers/post-delete', { postId: 't3_b' });
  assert.doesNotMatch(stored(), /t3_b/);
});

test('Reddit refuses the post: picks stay, the second try is already booked and posts once', async () => {
  await pick('t3_a');
  mock.timers.setTime(MON);
  site.broken.add('submitCustomPost');
  await monday();
  assert.equal(site.jobs.length, 1);
  assert.equal(+site.jobs[0]!.runAt, MON + 3600_000);
  assert.match((await week()).showForm.form.description, /Monday's post failed: Reddit refused the post/);
  site.broken.clear();
  mock.timers.setTime(MON + 3600_000);
  await call('/internal/scheduler/retry', { data: { attempt: 2 } });
  assert.equal(madePosts().length, 1);
});

test('no key, or a key Google does not answer: the post still goes out', async () => {
  await pick('t3_a');
  site.settings.geminiKey = 'k';
  const f = mock.method(globalThis, 'fetch', async () => new Response('no', { status: 503 }));
  mock.timers.setTime(MON);
  await monday();
  f.mock.restore();
  assert.equal(f.mock.callCount(), 1);
  assert.equal(madePosts().length, 1);
  assert.doesNotMatch(site.posts.get('t3_week1')!.text, /AI summary/);
});

test('posting off: picking and the preview work, Monday makes no post, pin or comment', async () => {
  site.settings.postMondays = false;
  const form = await open('t3_a');
  assert.match(form.showForm.form.description, /Monday posts are off\. Picks wait until a mod uses Mod picks: post now\./);
  await send({ note: 'Trial', showName: true });
  assert.match((await week()).showForm.form.description, /^Monday posts are off\. Picks wait until a mod uses Mod picks: post now\. 1 pick so far\./);
  mock.timers.setTime(MON);
  await monday();
  mock.timers.setTime(MON + 3600_000);
  await call('/internal/scheduler/retry', { data: { attempt: 2 } });
  assert.deepEqual(site.writes, []);
  const later = (await week()).showForm.form.description;
  assert.match(later, /1 pick from an earlier week is waiting\. It joins the next post that has room\./);
  assert.doesNotMatch(later, /Posting was off/);

  site.settings.postMondays = true;
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  assert.equal(madePosts().length, 1);
  assert.match(site.posts.get('t3_week1')!.text, /Matching skin tones/);
});

test('posting off: an edit to a post already up leaves no new comments', async () => {
  site.settings.pickComments = false;
  await pick('t3_a', 'one');
  mock.timers.setTime(MON);
  await monday();
  Object.assign(site.settings, { postMondays: false, pickComments: true });
  context.postId = 't3_week1';
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', note: 'two' })).status, 200);
  assert.ok(!site.writes.some((w) => w.startsWith('comment')));
  assert.match(site.posts.get('t3_week1')!.text, /two/);
});

test('a run that never happened does not strand its picks', async () => {
  await pick('t3_a');
  mock.timers.setTime(MON + 2 * DAY); // Monday came and went with no run
  assert.match((await week()).showForm.form.description, /1 pick from an earlier week is waiting/);
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  assert.match(site.posts.get('t3_week1')!.text, /Matching skin tones/);
});

test('the author deletes a picked post after it was published: its words leave the post and the storage', async () => {
  await pick('t3_a', 'Note');
  await pick('t3_b');
  mock.timers.setTime(MON);
  await monday();
  mock.timers.setTime(MON + 20 * DAY);
  Object.assign(site.posts.get('t3_a')!, { removed: true, authorName: '[deleted]' });
  await call('/internal/triggers/post-delete', { type: 'PostDelete', postId: 't3_a' });
  assert.doesNotMatch(stored(), /Matching skin tones|someone/);
  assert.doesNotMatch(site.posts.get('t3_week1')!.text, /Matching skin tones|someone/);
  assert.match(site.posts.get('t3_week1')!.text, /Night exteriors/);
  assert.equal(madePosts().length, 1);
});

test('a deleted post takes the comment picked under it, and a refused update still clears the storage', async () => {
  await pick('t1_c');
  mock.timers.setTime(MON);
  await monday();
  site.posts.get('t3_b')!.removed = true;
  site.broken.add('update');
  await call('/internal/triggers/post-delete', { postId: 't3_b' });
  assert.doesNotMatch(stored(), /Night exteriors|helper/);
  site.broken.clear();
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  assert.match(site.posts.get('t3_week1')!.text, /No picks to show in this post\./);
});

test('a deleted comment that was never picked touches nothing', async () => {
  await pick('t3_a');
  await call('/internal/triggers/comment-delete', { commentId: 't1_zzz', postId: 't3_a' });
  assert.match((await week()).showForm.form.description, /1 pick so far/);
});

test('the daily refresh drops a card whose author deleted their account, and says nothing new', async () => {
  site.settings.pickComments = false;
  await pick('t3_a');
  await pick('t3_b');
  mock.timers.setTime(MON);
  await monday();
  Object.assign(site.settings, { pickComments: true, geminiKey: 'k' });
  site.posts.get('t3_a')!.authorName = '[deleted]';
  mock.timers.setTime(MON + DAY);
  site.writes = [];
  await call('/internal/scheduler/refresh');
  assert.deepEqual(site.writes, ['update t3_week1']);
  assert.doesNotMatch(stored(), /Matching skin tones|someone/);
});

test('cards view: a reader sees no moderator names; a mod gets Edit only where allowed', async () => {
  await pick('t3_a');
  mock.timers.setTime(MON);
  await monday();
  context.postId = 't3_week1';
  as('reader');
  assert.doesNotMatch(JSON.stringify(await call('/api/cards', null, 'GET')), /ann/);
  assert.deepEqual(await call('/api/me', null, 'GET'), { status: 200, isMod: false });
  const asked = site.calls.getModerators;
  await call('/api/cards', null, 'GET');
  await call('/api/me', null, 'GET');
  assert.equal(site.calls.getModerators, asked, 'readers do not cost a Reddit call each');
  as('ann');
  assert.deepEqual(Object.keys((await call('/api/me', null, 'GET')).editable), ['t3_a']);
  as('ben');
  assert.deepEqual((await call('/api/me', null, 'GET')).editable, {});
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', note: 'x' })).status, 403);
});

test('cards view: a moderator Reddit lists with no name does not hide Edit from the others', async () => {
  await pick('t3_a');
  mock.timers.setTime(MON);
  await monday();
  context.postId = 't3_week1';
  site.mods = new Map([[undefined as unknown as string, []], ...site.mods]);
  as('ann');
  assert.deepEqual(Object.keys((await call('/api/me', null, 'GET')).editable ?? {}), ['t3_a']);
});

test('cards view: a post stored before cards carried their week shows with no Edit and no error', async () => {
  const { redis } = await import('../testing/fakeDevvit.ts');
  await redis.set('cards:t3_old', JSON.stringify({ v: 1, week: 'Dec 14 to Dec 20', cards: [], intro: '', reminders: [], subredditName: 's' }));
  context.postId = 't3_old';
  as('ann');
  const me = await call('/api/me', null, 'GET');
  assert.equal(me.status, 200);
  assert.deepEqual(me.editable, {});
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', note: 'x' })).status, 404);
});

test('edit on a card: saved, already gone, Reddit down, and a run in progress', async () => {
  await pick('t3_a', 'one');
  await pick('t3_b');
  mock.timers.setTime(MON);
  await monday();
  context.postId = 't3_week1';
  assert.deepEqual(await call('/api/picks/edit', { pickId: 't3_a', note: 'two' }), { status: 200, result: 'saved' });
  site.broken.add('update');
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', note: 'three' })).status, 202);
  site.broken.clear();
  assert.equal((await call('/api/me', null, 'GET')).stale, true);
  // Another mod's edit lands while this one is being written to the post: both words end up right.
  site.before.set('update', async () => {
    assert.equal((await call('/api/picks/edit', { pickId: 't3_b', note: 'from the other mod' })).status, 202);
  });
  await call('/api/picks/edit', { pickId: 't3_a', note: 'four' });
  assert.equal((await call('/api/me', null, 'GET')).stale, true);
  mock.timers.setTime(MON + 7 * DAY);
  await monday();
  assert.match(site.posts.get('t3_week1')!.text, /four[\s\S]*from the other mod/);
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', drop: true })).result, 'removed');
  assert.equal((await call('/api/picks/edit', { pickId: 't3_a', drop: true })).status, 404);
});

test('a pick taken out while its comment is being written takes the comment with it', async () => {
  await pick('t3_a');
  const value = field(await week(), 'dropIds').options[0].value;
  mock.timers.setTime(MON);
  site.before.set('submitComment', async () => void (await call('/internal/form/week-submit', { dropIds: [value] })));
  await monday();
  assert.ok(site.writes.includes('delete t1_app2'));
});

test('a slow run stops leaving comments in time and the retry leaves the rest, none twice', async () => {
  await pick('t3_a');
  await pick('t3_b');
  await pick('t1_c');
  mock.timers.setTime(MON);
  site.before.set('submitComment', async () => mock.timers.setTime(MON + 19_000));
  await monday();
  const comments = () => site.writes.filter((w) => w.startsWith('comment'));
  assert.equal(comments().length, 1);
  assert.equal(+site.jobs.at(-1)!.runAt, MON + 79_000);
  mock.timers.setTime(MON + 79_000);
  await call('/internal/scheduler/retry', { data: site.jobs.at(-1)!.data });
  assert.deepEqual(comments().map((w) => w.split(' on ')[1]).sort(), ['t1_c', 't3_a', 't3_b']);
  assert.equal(madePosts().length, 1);
});

test('Reddit down when a menu opens: a plain message, nothing saved', async () => {
  site.broken.add('settings');
  assert.equal(text(await open('t3_a')), "Couldn't open that. Try again in a minute.");
  assert.equal(text(await week()), "Couldn't open that. Try again in a minute.");
});

test('settings page checks: title and key', async () => {
  const title = (value: string) => call('/internal/settings/validate-title', { value });
  assert.equal((await title('')).success, false);
  assert.equal((await title('Picks {week}')).success, true);
  assert.equal((await call('/internal/settings/validate-key', { value: '' })).success, true);
  const f = mock.method(globalThis, 'fetch', async () => new Response('{"error":{"message":"API key not valid"}}', { status: 400 }));
  assert.match((await call('/internal/settings/validate-key', { value: 'bad' })).error, /didn't accept this key/);
  f.mock.restore();
});

// Findings of the outside review, Mon 12/28.
const google = (during: () => Promise<void>) =>
  mock.method(globalThis, 'fetch', async () => (await during(), new Response('no', { status: 503 })));

test('a mod deletes the weekly post: later edits and retries never put up a new one', async () => {
  await pick('t3_a');
  await pick('t3_b');
  const w = await week();
  mock.timers.setTime(MON);
  await monday();
  site.posts.get('t3_week1')!.removed = true;
  site.settings.postMondays = false;
  await call('/internal/form/week-submit', { dropIds: [field(w, 'dropIds').options[0].value] });
  site.settings.postMondays = true;
  mock.timers.setTime(MON + 3600_000);
  await call('/internal/scheduler/retry', { data: { attempt: 2 } });
  assert.equal(madePosts().length, 1);
});

test('deleting the weekly post itself clears its stored cards', async () => {
  await pick('t3_a');
  mock.timers.setTime(MON);
  await monday();
  assert.match(stored(), /Matching skin tones/);
  site.posts.get('t3_week1')!.removed = true;
  await call('/internal/triggers/post-delete', { postId: 't3_week1' });
  assert.doesNotMatch(stored(), /Matching skin tones/);
});

test('an author deletes a picked post while the run is waiting on Google: it is off the post when the run ends', async () => {
  await pick('t3_a');
  await pick('t3_b');
  site.settings.geminiKey = 'k';
  mock.timers.setTime(MON);
  const f = google(async () => {
    if (site.posts.get('t3_a')!.removed) return;
    mock.timers.setTime(MON + 5000);
    site.posts.get('t3_a')!.removed = true;
    await call('/internal/triggers/post-delete', { postId: 't3_a' });
  });
  await monday();
  f.mock.restore();
  assert.doesNotMatch(stored(), /Matching skin tones/);
  assert.doesNotMatch(site.posts.get('t3_week1')!.text, /Matching skin tones/);
});

test('a note saved while the comments are going out is kept, and no pick gets two comments', async () => {
  await pick('t3_a', 'old');
  await open('t3_a');
  mock.timers.setTime(MON);
  site.before.set('submitComment', async () => void (await call('/internal/form/edit-submit', { note: 'new' })));
  await monday();
  mock.timers.setTime(MON + 60_000);
  context.postId = 't3_week1';
  await call('/api/picks/edit', { pickId: 't3_a', note: 'newer' });
  assert.equal(site.writes.filter((x) => x.startsWith('comment')).length, 1);
  assert.match(site.posts.get('t3_week1')!.text, /newer/);
});

test('a run Reddit killed before its lock got an expiry does not lock the week for good', async () => {
  await pick('t3_a');
  const { redis } = await import('../testing/fakeDevvit.ts');
  await redis.hSet(`lock:week:${WK}`, { claimed: String(MON) });
  mock.timers.setTime(MON + 60_000);
  await monday();
  assert.equal(madePosts().length, 0, 'a fresh lock still holds');
  mock.timers.setTime(MON + 3600_000);
  await call('/internal/scheduler/retry', { data: { attempt: 2 } });
  assert.equal(madePosts().length, 1);
});

test('the menu forms open for mods only', async () => {
  await pick('t3_a', 'private note');
  as('reader');
  assert.equal(text(await week()), 'Only mods can change picks.');
  assert.equal(text(await open('t3_a')), 'Only mods can change picks.');
});

test('an edit and the comment id written at the same moment both land', async () => {
  await pick('t3_a', 'old');
  const store = await import('../adapters/store.ts');
  await Promise.all([
    store.patchPick(WK, 't3_a', { note: 'new' }),
    store.patchPick(WK, 't3_a', { commentId: 't1_x' }),
  ]);
  const p = await store.getPick(WK, 't3_a');
  assert.deepEqual([p!.note, p!.commentId], ['new', 't1_x']);
  assert.equal(await store.patchPick(WK, 't3_gone', { note: 'x' }), false);
  assert.equal(await store.getPick(WK, 't3_gone'), null);
});
