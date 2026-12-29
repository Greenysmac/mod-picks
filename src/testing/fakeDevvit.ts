/**
 * An in-memory stand-in for `@devvit/web/server`, so the route tests press every button the way Reddit
 * would call it, with no network. Import `./setup.ts` first: it points the package name here.
 */
type Dict = Record<string, any>;

export const context: Dict = { subredditName: 'colorists', userId: 't2_ann', postId: undefined };

const strings = new Map<string, string>();
const hashes = new Map<string, Map<string, string>>();
const versions = new Map<string, number>();
const touch = (k: string) => versions.set(k, (versions.get(k) ?? 0) + 1);

export const redis: Dict = {
  get: async (k: string) => strings.get(k),
  set: async (k: string, v: string) => (touch(k), strings.set(k, v), 'OK'),
  del: async (...ks: string[]) => ks.forEach((k) => (touch(k), strings.delete(k), hashes.delete(k))),
  expire: async () => {},
  hGet: async (k: string, f: string) => hashes.get(k)?.get(f),
  hGetAll: async (k: string) => Object.fromEntries(hashes.get(k) ?? []),
  hLen: async (k: string) => hashes.get(k)?.size ?? 0,
  hSet: async (k: string, o: Record<string, string>) => {
    touch(k);
    const h = hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
    for (const [f, v] of Object.entries(o)) h.set(f, v);
    return Object.keys(o).length;
  },
  hSetNX: async (k: string, f: string, v: string) => {
    const h = hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
    if (h.has(f)) return 0;
    touch(k);
    h.set(f, v);
    return 1;
  },
  hDel: async (k: string, fs: string[]) => (touch(k), fs.filter((f) => hashes.get(k)?.delete(f)).length),
  watch: async (k: string) => {
    const seen = versions.get(k);
    const queue: (() => Promise<unknown>)[] = [];
    return {
      unwatch: async () => {},
      multi: async () => {},
      hDel: async (key: string, fs: string[]) => void queue.push(() => redis.hDel(key, fs)),
      hSet: async (key: string, o: Record<string, string>) => void queue.push(() => redis.hSet(key, o)),
      exec: async () => {
        if (versions.get(k) !== seen) throw new Error('changed');
        const out = [];
        for (const q of queue) out.push(await q());
        return out;
      },
    };
  },
};

export type FakePost = Dict;
/** Everything on the pretend subreddit, and a list of every write the app made there. */
export const site = {
  posts: new Map<string, FakePost>(),
  comments: new Map<string, Dict>(),
  /** Username to moderator permissions. */
  mods: new Map<string, string[]>(),
  /** User id to username. */
  users: new Map<string, string>(),
  writes: [] as string[],
  /** Pinned post ids in spot order. */
  pins: [] as string[],
  calls: {} as Record<string, number>,
  jobs: [] as Dict[],
  settings: {} as Dict,
  /** Method names that throw, the way Reddit does when it is down or refuses. */
  broken: new Set<string>(),
  /** Runs before the named method, for a second mod acting in the middle. */
  before: new Map<string, () => Promise<void>>(),
  next: 1,
};

async function step(name: string): Promise<void> {
  site.calls[name] = (site.calls[name] ?? 0) + 1;
  const hook = site.before.get(name);
  if (hook) {
    site.before.delete(name);
    await hook();
  }
  if (site.broken.has(name)) throw new Error(`${name} is down`);
}

export function addPost(id: string, over: Dict = {}): FakePost {
  const post: FakePost = {
    id, title: `Title of ${id}`, authorName: 'poster', body: 'Body.', permalink: `/r/colorists/comments/${id.slice(3)}/x/`,
    removed: false, spam: false, removedByCategory: undefined, stickied: false, ...over,
  };
  post.distinguish = async () => (await step('distinguish'), void site.writes.push(`distinguish ${id}`));
  // The way Reddit does it: pinning into a held spot replaces the post there, unpinning moves the next one
  // up, and pinning a pinned post is refused (seen on the live subs, Nov 24 and 27, 2026).
  if (post.stickied) site.pins.push(id);
  Object.defineProperty(post, 'stickied', { get: () => site.pins.includes(id) });
  post.sticky = async (slot: number) => {
    await step('sticky');
    if (site.pins.includes(id)) throw new Error('409');
    if (slot <= site.pins.length) site.pins[slot - 1] = id;
    else site.pins.push(id);
    site.writes.push(`pin ${id} ${slot}`);
  };
  post.unsticky = async () => ((site.pins = site.pins.filter((p) => p !== id)), void site.writes.push(`unpin ${id}`));
  post.isHighlighted = async () => site.pins.includes(id);
  post.setTextFallback = async (o: Dict) => (await step('update'), (post.text = o.text), void site.writes.push(`update ${id}`));
  post.setPostData = async (d: Dict) => void (post.postData = d);
  post.setCustomPostStyles = async (s: Dict) => void (post.styles = s);
  site.posts.set(id, post);
  return post;
}

export function addComment(id: string, postId: string, over: Dict = {}): Dict {
  const comment: Dict = {
    id, postId, body: 'A comment.', authorName: 'commenter', permalink: `/r/colorists/comments/${postId.slice(3)}/x/${id.slice(3)}/`,
    removed: false, spam: false, ...over,
  };
  comment.distinguish = async () => void site.writes.push(`distinguish ${id}`);
  comment.delete = async () => (site.comments.delete(id), void site.writes.push(`delete ${id}`));
  site.comments.set(id, comment);
  return comment;
}

export const reddit: Dict = {
  getPostById: async (id: string) => {
    await step('getPostById');
    const p = site.posts.get(id);
    if (!p) throw new Error('no such post');
    return p;
  },
  getCommentById: async (id: string) => {
    await step('getCommentById');
    const c = site.comments.get(id);
    if (!c) throw new Error('no such comment');
    return c;
  },
  getCurrentUsername: async () => site.users.get(context.userId),
  getUserByUsername: async (name: string) => ({ getModPermissionsForSubreddit: async () => site.mods.get(name) ?? [] }),
  getModerators: (o: Dict) => ({
    all: async () => {
      await step('getModerators');
      return [...site.mods.keys()].filter((m) => !o.username || m === o.username).map((username) => ({ username }));
    },
  }),
  getHotPosts: () => ({
    all: async () => {
      await step('getHotPosts');
      const pinned = site.pins.map((id) => site.posts.get(id)!);
      return [...pinned, ...[...site.posts.values()].filter((p) => !pinned.includes(p))];
    },
  }),
  submitCustomPost: async (o: Dict) => {
    await step('submitCustomPost');
    const id = `t3_week${site.next++}`;
    site.writes.push(`post ${id}`);
    return addPost(id, { title: o.title, text: o.textFallback.text, postData: o.postData, styles: o.styles, authorName: 'modcrew-weekly-picks' });
  },
  submitComment: async (o: Dict) => {
    await step('submitComment');
    const id = `t1_app${site.next++}`;
    site.writes.push(`comment ${id} on ${o.id}`);
    return addComment(id, 't3_x', { body: o.text, authorName: 'modcrew-weekly-picks' });
  },
};

export const settings: Dict = {
  get: async (k: string) => (await step('settings'), site.settings[k]),
};

export const scheduler: Dict = {
  runJob: async (job: Dict) => (await step('runJob'), site.jobs.push(job), `job${site.jobs.length}`),
};

export const createServer = undefined;
export const getServerPort = () => 0;

/** Back to an empty subreddit with two mods: ann with every permission, ben with none that matter here. */
export function reset(): void {
  strings.clear();
  hashes.clear();
  versions.clear();
  site.posts.clear();
  site.comments.clear();
  site.mods = new Map([['ann', ['all']], ['ben', ['flair']]]);
  site.users = new Map([['t2_ann', 'ann'], ['t2_ben', 'ben'], ['t2_reader', 'reader']]);
  site.writes = [];
  site.pins = [];
  site.calls = {};
  site.jobs = [];
  site.settings = {
    postTitle: 'Mod picks ({week})', intro: 'Intro.', reminders: '', creditAuthors: false,
    pickerNames: ['choose-hidden'], pickComments: true, aiSummaries: true, geminiKey: '', geminiModel: ['gemini-4-hydrogen'],
    postMondays: true, pinSlot: ['second'],
  };
  site.broken.clear();
  site.before.clear();
  site.next = 1;
  context.subredditName = 'colorists';
  context.userId = 't2_ann';
  context.postId = undefined;
}

/** What is stored, for asserting that something is really gone. */
export const stored = (): string =>
  JSON.stringify([[...strings.entries()], [...hashes.entries()].map(([k, v]) => [k, [...v.entries()]])]);
