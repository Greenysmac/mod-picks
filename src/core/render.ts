import { APP_TITLE, AUTHOR_MENTIONS } from './config.ts';
import type { Item } from './config.ts';
import { cut, esc, oneLine, splitReminders } from './text.ts';
import { weekLabel } from './week.ts';

import { pickedByName } from './names.ts';
import type { PickerNames } from './names.ts';

/** `pickId`, `by` and `showName` describe the pick behind the item; without `by` no picker is shown. */
export type RenderItem = Item & { note: string; summary: string; pickId?: string; by?: string; showName?: boolean };

/** The bare picker name for an item under the team's mode, or ''. */
export function itemPicker(item: RenderItem, mode: PickerNames): string {
  return pickedByName({ by: item.by ?? '', showName: item.showName ?? false }, mode);
}

export function renderTitle(template: string, weekKey: string, through?: string): string {
  return cut(template.split('{week}').join(weekLabel(weekKey, through)).trim(), 300);
}

/** The text of the second line: the mod's note, else the AI summary, else none. */
export function secondLine(item: { note: string; summary: string }): string | null {
  const note = oneLine(item.note);
  if (note) return `Mod note: ${note}`;
  const summary = item.summary.trim();
  if (summary) return `AI summary: ${summary}`;
  return null;
}

export function renderBody(
  input: { weekKey: string; through?: string; intro: string; items: RenderItem[]; reminders: string; subredditName: string },
  mentions: boolean = AUTHOR_MENTIONS,
  pickerNames: PickerNames = 'choose-hidden',
): string {
  // A bare name can hold underscores, which markdown would read as italics; a u/ name links as typed.
  const credit = (name: string) => (mentions ? `u/${name}` : esc(name));
  const blocks: string[] = [`Mod picks, ${weekLabel(input.weekKey, input.through)}.`];

  const intro = input.intro.trim();
  if (intro) blocks.push(intro);

  const lines: string[] = [];
  input.items.forEach((item, i) => {
    const n = i + 1;
    const picker = itemPicker(item, pickerNames);
    const pickedBy = picker ? `, picked by ${esc(picker)}` : '';
    let first =
      item.kind === 'post'
        ? `${n}. **[${esc(item.title)}](${item.url})** by ${credit(item.author)}${pickedBy}`
        : `${n}. **[Comment by ${credit(item.author)}](${item.url})** on "${esc(item.title)}"${pickedBy}`;
    const second = secondLine(item);
    if (second) {
      first += '  ';
      lines.push(first, `   ${second}`);
    } else {
      lines.push(first);
    }
  });
  blocks.push(lines.length ? lines.join('\n') : 'No picks to show in this post.');

  const reminders = splitReminders(input.reminders);
  if (reminders.length) {
    blocks.push(['**Reminders**', '', ...reminders.map((r) => `- ${r}`)].join('\n'));
  }

  const hasSummary = input.items.some((it) => secondLine(it)?.startsWith('AI summary: '));
  const aiNote = hasSummary ? 'Lines marked AI summary are written by AI. ' : '';
  blocks.push(
    `---\n^(${aiNote}Picked by the r/${input.subredditName} mod team with the ${APP_TITLE} app.)`,
  );
  return blocks.join('\n\n');
}
