import { esc } from './text.ts';

/** The app's one-line comment on a picked post (top-level) or comment (reply). `postTitle` is the weekly post's title. */
export function pickedCommentText(kind: 'post' | 'comment', postTitle: string, permalink: string): string {
  const what = kind === 'post' ? 'post' : 'comment';
  return `This ${what} was picked by the mod team for [${esc(postTitle)}](${permalink}).`;
}
