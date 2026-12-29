import { context, reddit } from '@devvit/web/server';
import { EXCERPT_MAX } from '../core/config.ts';
import type { Item } from '../core/config.ts';
import { postHeight } from '../core/cards.ts';
import type { CardsData } from '../core/cards.ts';
import { chooseSlot } from '../core/sticky.ts';
import type { PinSlot } from '../core/sticky.ts';
import type { PinPlan } from '../core/forms.ts';
import { cutAtWord, oneLine } from '../core/text.ts';
import type { LastPost, Resolved } from '../core/weekly.ts';

const SITE = 'https://www.reddit.com';

const isPostId = (id: string): id is `t3_${string}` => id.startsWith('t3_');
const isCommentId = (id: string): id is `t1_${string}` => id.startsWith('t1_');

type PostLike = {
  removed: boolean;
  spam: boolean;
  removedByCategory?: string | undefined;
  authorName: string;
};

function postIsDead(p: PostLike): boolean {
  return p.removed || p.spam || Boolean(p.removedByCategory) || p.authorName === '[deleted]';
}

const excerptOf = (body: string | undefined) => cutAtWord(oneLine(body ?? ''), EXCERPT_MAX);

/** `item: null` means dead (removed or deleted). `threw` means Reddit did not answer. */
export async function resolve(id: string): Promise<Resolved> {
  try {
    if (isPostId(id)) {
      const post = await reddit.getPostById(id);
      if (postIsDead(post)) return { item: null, threw: false };
      const item: Item = {
        id,
        kind: 'post',
        postId: id,
        title: post.title,
        author: post.authorName,
        url: SITE + post.permalink,
        excerpt: excerptOf(post.body),
      };
      return { item, threw: false };
    }
    if (isCommentId(id)) {
      const comment = await reddit.getCommentById(id);
      const body = comment.body;
      if (
        comment.removed ||
        comment.spam ||
        comment.authorName === '[deleted]' ||
        body === '[deleted]' ||
        body === '[removed]'
      ) {
        return { item: null, threw: false };
      }
      const post = await reddit.getPostById(comment.postId);
      if (postIsDead(post)) return { item: null, threw: false };
      const item: Item = {
        id,
        kind: 'comment',
        postId: comment.postId,
        title: post.title,
        author: comment.authorName,
        url: SITE + comment.permalink,
        excerpt: excerptOf(body),
      };
      return { item, threw: false };
    }
    return { item: null, threw: false };
  } catch {
    return { item: null, threw: true };
  }
}

export async function currentUsername(): Promise<string> {
  return (await reddit.getCurrentUsername()) ?? 'unknown';
}

/** The moderator permissions of `username` in this subreddit. `[]` when not a mod or on any error. */
export async function modPerms(username: string): Promise<string[]> {
  try {
    const user = await reddit.getUserByUsername(username);
    if (!user) return [];
    return await user.getModPermissionsForSubreddit(context.subredditName);
  } catch {
    return [];
  }
}

/** True when `username` moderates this subreddit. False on any error. */
export async function isMod(username: string): Promise<boolean> {
  try {
    if (!username || username === 'unknown') return false;
    const list = await reddit.getModerators({ subredditName: context.subredditName, username }).all();
    return list.some((m) => m.username.toLowerCase() === username.toLowerCase());
  } catch {
    return false;
  }
}

/** Every moderator's username, lowercase; one that comes back with no name is skipped. Throws when Reddit can't be read. */
export async function modNames(): Promise<string[]> {
  const list = await reddit.getModerators({ subredditName: context.subredditName }).all();
  return list.flatMap((m) => (m.username ? [m.username.toLowerCase()] : []));
}

/**
 * An interactive card post from the app account; old Reddit gets the markdown body.
 * The card data itself goes to Redis under the returned id (see weekly.ts).
 */
export async function submit(title: string, body: string, cards: CardsData): Promise<string> {
  const post = await reddit.submitCustomPost({
    subredditName: context.subredditName,
    title,
    entry: 'default',
    textFallback: { text: body },
    postData: { v: 1, week: cards.week, count: cards.cards.length },
    styles: {
      heightPixels: postHeight(cards.cards.length, cards.reminders.length > 0),
      backgroundColor: '#00000000',
      backgroundColorDark: '#00000000',
    },
  });
  return post.id;
}

/** Updates the week's post in place: text fallback, post data and height. Never re-pins. */
export async function update(postId: string, title: string, body: string, cards: CardsData): Promise<void> {
  void title; // Reddit does not let an app retitle a custom post; the title stays as first posted.
  if (!isPostId(postId)) throw new Error('bad post id');
  const post = await reddit.getPostById(postId);
  await post.setTextFallback({ text: body });
  await post.setPostData({ v: 1, week: cards.week, count: cards.cards.length });
  await post.setCustomPostStyles({
    heightPixels: postHeight(cards.cards.length, cards.reminders.length > 0),
    backgroundColor: '#00000000',
    backgroundColorDark: '#00000000',
  });
}

/** True while the post is still there (not deleted or removed). Throws when Reddit can't be read. */
export async function exists(postId: string): Promise<boolean> {
  if (!isPostId(postId)) return false;
  return !postIsDead(await reddit.getPostById(postId));
}

/** One distinguished comment on a picked post (top-level) or comment (reply). Returns the comment id. */
export async function commentOnPick(item: Item, text: string): Promise<string> {
  const target = item.id;
  let comment;
  if (isPostId(target)) comment = await reddit.submitComment({ id: target, text });
  else if (isCommentId(target)) comment = await reddit.submitComment({ id: target, text });
  else throw new Error('bad item id');
  // The comment is already up. If distinguishing fails, keep its id so no second comment is posted.
  try {
    await comment.distinguish();
  } catch (e) {
    console.error(`distinguish comment failed: ${e instanceof Error ? e.name : 'Error'}`);
  }
  return comment.id;
}

export async function deleteComment(id: string): Promise<void> {
  if (!isCommentId(id)) return;
  const comment = await reddit.getCommentById(id);
  await comment.delete();
}

export async function distinguish(postId: string): Promise<void> {
  if (!isPostId(postId)) return;
  const post = await reddit.getPostById(postId);
  await post.distinguish();
}

/** The spot a new picks post takes and what it replaces there. Throws when Reddit can't be read. */
export async function pinPlan(last: LastPost | null, preferred: PinSlot): Promise<PinPlan> {
  // Reddit lists pinned posts first, in slot order, so the nth pinned post holds slot n.
  const hot = await reddit.getHotPosts({ subredditName: context.subredditName, limit: 10 }).all();
  const pinned = hot.filter((p) => p.stickied);
  const slot = chooseSlot(pinned.map((p) => p.id), last?.postId, preferred);
  const held = pinned[slot - 1];
  const takesLast = !!held && held.id === last?.postId;
  return { slot, takesLast, replaces: held && !takesLast ? held.title : null };
}

/**
 * Pins the post by the rules in core/sticky.ts and returns the spot. Throws when the pinned posts can't
 * be read or Reddit refuses, so a post is never pinned over one the app could not see.
 */
export async function pin(args: { postId: string; last: LastPost | null; preferred: PinSlot }): Promise<number | null> {
  if (!isPostId(args.postId)) return null;
  const lastId = args.last?.postId;
  const { slot } = await pinPlan(args.last, args.preferred);
  const post = await reddit.getPostById(args.postId);
  await post.sticky(slot);
  // Last week's post normally just lost its spot to this one. Highlights hold more than two posts, so
  // it can still be in the list: take it out, or it comes back when another pin is removed.
  if (lastId && isPostId(lastId) && lastId !== args.postId) {
    try {
      const prev = await reddit.getPostById(lastId);
      if (prev.stickied || (await prev.isHighlighted())) await prev.unsticky();
    } catch (e) {
      console.error(`unpin last week's post failed: ${e instanceof Error ? e.name : 'Error'}`);
    }
  }
  return slot;
}
