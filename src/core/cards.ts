import { AUTHOR_MENTIONS } from './config.ts';
import type { PickerNames } from './names.ts';
import { itemPicker } from './render.ts';
import type { RenderItem } from './render.ts';
import { oneLine, splitReminders } from './text.ts';
import { weekLabel } from './week.ts';

export type Card = {
  pickId: string; // the pick's id, the same as the item's id
  by?: string; // real username of the picker; added by /api/cards for moderators only, never stored
  pickedBy: string; // bare username of the picker, '' when no name shows
  kind: 'post' | 'comment';
  title: string; // post title; for a comment, the title of the post it's on
  author: string; // already credited: 'u/name' when credit is on, else 'name'
  url: string; // reddit.com permalink
  note: string; // mod's note, one line, '' when none
  summary: string; // AI line, '' when none or when a note exists (note wins)
};

export type CardsData = {
  v: 1;
  weekKey: string; // e.g. 2026-12-07; picks for this post are stored under it
  week: string;
  intro: string;
  reminders: string[];
  cards: Card[];
  subredditName: string;
  hasSummary: boolean;
};

/** The card data for one weekly post. Same credit, note-over-summary and reminder rules as renderBody. */
export function buildCards(
  input: { weekKey: string; through?: string; intro: string; items: RenderItem[]; reminders: string; subredditName: string },
  mentions: boolean = AUTHOR_MENTIONS,
  pickerNames: PickerNames = 'choose-hidden',
): CardsData {
  const cards: Card[] = input.items.map((item) => {
    const note = oneLine(item.note);
    return {
      pickId: item.pickId ?? item.id,
      pickedBy: itemPicker(item, pickerNames),
      kind: item.kind,
      title: item.title,
      author: mentions ? `u/${item.author}` : item.author,
      url: item.url,
      note,
      summary: note ? '' : item.summary.trim(),
    };
  });
  return {
    v: 1,
    weekKey: input.weekKey,
    week: weekLabel(input.weekKey, input.through),
    intro: input.intro.trim(),
    reminders: splitReminders(input.reminders),
    cards,
    subredditName: input.subredditName,
    hasSummary: cards.some((c) => c.summary !== ''),
  };
}

/** The week form's preview. That box shows plain text, so this is the post's cards as text, with no links or markdown. */
export function previewText(...args: Parameters<typeof buildCards>): string {
  const data = buildCards(...args);
  const n = data.cards.length;
  const blocks = [`${n} ${n === 1 ? 'pick' : 'picks'} from ${data.week}`];
  if (data.intro) blocks.push(data.intro);
  data.cards.forEach((c, i) => {
    const pickedBy = c.pickedBy ? `, picked by ${c.pickedBy}` : '';
    const lines = [`${i + 1}. ${c.kind === 'comment' ? 'Comment' : 'Post'} by ${c.author}${pickedBy}`, c.kind === 'comment' ? `On: ${c.title}` : c.title];
    if (c.note) lines.push(`Mod note: ${c.note}`);
    else if (c.summary) lines.push(`AI summary: ${c.summary}`);
    blocks.push(lines.join('\n'));
  });
  if (data.reminders.length) blocks.push(['Reminders', ...data.reminders.map((r) => `- ${r}`)].join('\n'));
  return blocks.join('\n\n');
}

/** Height of the inline post in px: 260 for one pick, 416 for two, 512 for three or more. */
export function postHeight(count: number, hasReminders = false): number {
  if (count <= 1) return hasReminders ? 320 : 260;
  if (count === 2) return hasReminders ? 460 : 416;
  return 512;
}
