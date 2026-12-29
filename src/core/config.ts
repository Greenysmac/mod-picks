export const APP_TITLE = 'Mod picks from last week';
// Fallback only; each subreddit's mods choose with the creditAuthors setting (default off).
export const AUTHOR_MENTIONS = false;
export const RUN_DAY_UTC = 1; // Monday, must match the cron in devvit.json
export const RUN_HOUR_UTC = 14;
export const MAX_PICKS = 25;
export const NOTE_MAX = 200;
export const EXCERPT_MAX = 600;
export const SUMMARY_MAX_WORDS = 20;
export const SUMMARY_MAX_CHARS = 160;
export const TTL_SECONDS = 30 * 24 * 3600;
export const CARDS_TTL_SECONDS = 400 * 24 * 3600;
export const PICKS_TTL_SECONDS = CARDS_TTL_SECONDS;
export const PENDING_TTL_SECONDS = 600;
/** Reddit stops a request at 30 seconds. A run stops leaving comments after this long; the retry does the rest. */
export const RUN_BUDGET_MS = 18 * 1000;
/** Reddit refused the weekly post: the one more try comes this long after. */
export const RETRY_DELAY_MS = 60 * 60 * 1000;
/** How far back deletions and the daily refresh look. Short of PICKS_TTL_SECONDS, so the picks are still stored. */
export const WEEKS_KEPT = 56;
/** How far back the pick menu looks for the same post or comment in an earlier week. */
export const REPEAT_WEEKS = 8;

/**
 * How long a week record is kept. A published week's record names its post, and picks stay editable
 * for as long as they are stored, so it lives as long as they do. An 'off' week (posting switched off)
 * keeps its picks waiting just as long. Other records are short-lived.
 */
export function weekTtlSeconds(outcome: string): number {
  return outcome === 'posted' || outcome === 'unpinned' || outcome === 'off' ? PICKS_TTL_SECONDS : TTL_SECONDS;
}
export const MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash'] as const;
export const HYPE = [
  'amazing',
  'awesome',
  'incredible',
  'must-read',
  'must-see',
  'game-changing',
  'stunning',
  'epic',
  'mind-blowing',
  'insane',
  'ultimate',
];

/** A mod's pick, as stored in the `picks:<weekKey>` hash. */
export type Pick = {
  id: string;
  postId: string;
  note: string;
  by: string;
  at: number;
  /** Whether the picker's name shows on the card ("picked by <name>"). */
  showName: boolean;
  /** AI line, stored once written. */
  summary?: string;
  /** Id of the app's comment on the picked post or comment. */
  commentId?: string;
  editedBy?: string;
  editedAt?: number;
};

/** A post or comment, read live from Reddit. */
export type Item = {
  id: string;
  kind: 'post' | 'comment';
  postId: string;
  title: string;
  author: string;
  url: string;
  excerpt: string;
};

export type PickWithItem = { pick: Pick; item: Item };
