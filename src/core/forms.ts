import { MAX_PICKS, NOTE_MAX, RETRY_DELAY_MS } from './config.ts';
import type { Item, Pick, PickWithItem } from './config.ts';
import { previewText } from './cards.ts';
import type { RenderItem } from './render.ts';
import { defaultShowName } from './names.ts';
import type { PinSlot } from './sticky.ts';
import type { PickerNames } from './names.ts';
import { cut, oneLine } from './text.ts';
import { formatDay, formatRun, lastRunAt, pickWeek, runAtForWeek } from './week.ts';

export type FormField = { type: string; name: string; label: string; [key: string]: unknown };
export type FormSpec = {
  name: string;
  form: {
    title: string;
    description: string;
    fields: FormField[];
    acceptLabel: string;
    cancelLabel?: string;
  };
  data?: Record<string, unknown>;
};

export type WeekRecord = { outcome: string; postId?: string; count?: number; reason?: string; at?: number; /** The day (YYYY-MM-DD) a mod put the post up with Post now. */ through?: string };

export const MSG = {
  removedAtOpen: "This one is removed or deleted, so it can't be a pick.",
  ownPost: "That's the picks post itself.",
  full: 'All 25 spots are taken. Take one out in Mod picks: this week.',
  timedOut: 'That form was already sent or timed out. Open Add to mod picks to check.',
  removedWhileEditing: 'This one was removed while the form was open. It drops out of the picks on its own.',
  removedWhileOpen: "This one was removed while the form was open, so it wasn't added.",
  failed: "Couldn't save the pick. Try again in a minute.",
  notInPicks: "This one isn't in the picks anymore. Use Add to mod picks to add it again.",
  menuFailed: "Couldn't open that. Try again in a minute.",
  weekFailed: "Couldn't save the changes. Try again in a minute.",
  noteUpdated: 'Pick updated.',
  notPublished: "Saved, but the post isn't updated yet. Edit it again in a few minutes to retry.",
  noChanges: 'No changes.',
  pickSaved: 'Pick saved. The post is updated.',
  onlyMods: 'Only mods can change picks.',
  gone: 'This pick is already gone. The cards are reloaded.',
  postNowEmpty: "No picks yet, so there's nothing to post.",
  postNowPerms: 'Posting the picks needs the Posts permission.',
  postNowUp: "This week's post is already up. New picks go in next week's post.",
  posted: "Posted and pinned. New picks go in next week's post.",
  postedUnpinned: "Posted, but Reddit didn't pin it. Pin it from the post's menu.",
  postNowFailed: "The post didn't go through. Picks are kept. Check the subreddit, then try again.",
  postNowBusy: 'The picks are being posted right now. Check the subreddit in a minute.',
} as const;

export const noteTooLong = (n: number) => `Keep the note to ${NOTE_MAX} characters. You're at ${n}.`;
export const noPermission = (by: string) =>
  `u/${by} picked this. Changing someone else's pick needs the Posts permission.`;

const picks = (n: number) => `${n} ${n === 1 ? 'pick' : 'picks'}`;
/** How many of the week's spots are still open once `n` are picked. */
export const spotsLeft = (n: number) =>
  n >= MAX_PICKS ? `All ${MAX_PICKS} spots are taken.` : `${MAX_PICKS - n} of ${MAX_PICKS} spots left.`;
const postHas = (n: number) => (n === 0 ? 'no picks' : picks(n));
export const addedToast = (n: number) => `Added to mod picks. ${spotsLeft(n)}`;
/** `n` is how many picks the week has now; `posted` when its post is up. */
export const droppedToast = (n: number, posted = false) =>
  posted ? `Taken out of the post. It has ${postHas(n)} now.` : `Taken out. ${spotsLeft(n)}`;
export const waitingLine = (n: number) =>
  `${n === 1 ? '1 pick from an earlier week is' : `${n} picks from earlier weeks are`} waiting. ${n === 1 ? 'It joins' : 'They join'} the next post that has room.`;
export const refusedLine = (n: number) =>
  n === 1
    ? "1 is someone else's pick and needs the Posts permission to take out."
    : `${n} are other mods' picks and need the Posts permission to take out.`;
/** The week form's result: what came out, what was already gone, what was refused, what is left. */
export function tookOutToast(r: { out: number; gone: number; refused: number; left: number; posted?: boolean }): string {
  const parts: string[] = [];
  if (r.out && r.gone) parts.push(`Took out ${r.out}, and ${r.gone} ${r.gone === 1 ? 'was' : 'were'} already out.`);
  else if (r.out) parts.push(`Took out ${r.out}.`);
  else if (r.gone === 1) parts.push('That pick was already out.');
  else if (r.gone) parts.push(`Those ${r.gone} picks were already out.`);
  if (r.refused) parts.push(refusedLine(r.refused));
  parts.push(r.posted ? `The post has ${postHas(r.left)} now.` : spotsLeft(r.left));
  return parts.join(' ');
}

/** What the second mod reads when the post or comment was already in the picks as they saved the form. */
export function alreadyPickedToast(input: {
  existing: Pick;
  username: string;
  /** Whether this mod may change `existing`. */
  canEdit: boolean;
  note: string;
  count: number;
}): { text: string; ok: boolean } {
  const { existing, note } = input;
  if (existing.by.toLowerCase() === input.username.toLowerCase()) {
    if (note === existing.note) return { text: addedToast(input.count), ok: true };
    return { text: "You already picked this one, so this note wasn't saved. Pick it again to edit yours.", ok: false };
  }
  if (!note) return { text: `u/${existing.by} picked this first, so it's already in. ${spotsLeft(input.count)}`, ok: false };
  const base = `u/${existing.by} picked this first, so your note wasn't saved.`;
  return { text: input.canEdit ? `${base} Pick it again to edit theirs.` : base, ok: false };
}

export const POSTING_OFF = 'Monday posts are off. Picks wait until a mod uses Mod picks: post now.';

/** A row in the week form's take-out list: its week travels along, so a form left open over Monday still hits the right pick. */
export const dropValue = (weekKey: string, id: string) => `${weekKey}|${id}`;

/** The week and pick id of a take-out row; a bare id belongs to `fallbackWeek`. Null when it is neither. */
export function parseDropValue(raw: unknown, fallbackWeek: string): { weekKey: string; id: string } | null {
  if (typeof raw !== 'string') return null;
  const m = /^(?:(\d{4}-\d{2}-\d{2})\|)?(t[13]_[a-z0-9]+)$/i.exec(raw);
  return m ? { weekKey: m[1] ?? fallbackWeek, id: m[2]! } : null;
}

/** The mod's words with whitespace and newlines collapsed. `tooLong` is checked on that form. */
export function checkNote(raw: unknown): { note: string; tooLong: boolean } {
  const note = oneLine(typeof raw === 'string' ? raw : '');
  return { note, tooLong: note.length > NOTE_MAX };
}

/** The item line as a sentence: Reddit's forms run the lines together, so each needs its own full stop. */
export function sentence(line: string): string {
  if (/[.!?…]"$/.test(line)) return line;
  return line.endsWith('"') ? `${line.slice(0, -1)}."` : `${line}.`;
}

export function itemLine(item: Item, titleMax = 80): string {
  const title = cut(item.title, titleMax);
  return item.kind === 'post'
    ? `"${title}" by u/${item.author}`
    : `Comment by u/${item.author} on "${title}"`;
}

/** "Changed by u/otherMod on Wed Dec 23." for an edited pick, '' for one never edited. */
export function changedLine(pick: Pick): string {
  if (!pick.editedBy || pick.editedAt === undefined) return '';
  return `Changed by u/${pick.editedBy} on ${formatDay(pick.editedAt)}.`;
}

const nameField = (value: boolean): FormField => ({
  type: 'boolean',
  name: 'showName',
  label: 'Show my name on this pick',
  helpText: 'On: the card says "picked by" and your username, with no u/, so no one is notified. Off: only other mods can see you picked it.',
  defaultValue: value,
});

/** The note goes in as the field's own default: Reddit's website ignores the form's `data` for it, and a blank box would erase the note on Save. */
const noteField = (note: string): FormField => ({
  type: 'paragraph',
  name: 'note',
  label: 'Why this one? (optional)',
  placeholder: 'One sentence for the community',
  helpText: `Up to ${NOTE_MAX} characters, shown in the post as written. Left blank, the post shows a one-line AI summary if your team set a Gemini key, otherwise just the title.`,
  lineHeight: 3,
  required: false,
  defaultValue: note,
});

/** A form reopened with a note over the limit says so first, since the toast is gone in seconds. */
const tooLongLine = (note: string): string[] => {
  const n = oneLine(note).length;
  return n > NOTE_MAX ? [noteTooLong(n)] : [];
};

/** Picker-name options for the menu forms. Without them (or with mode 'never') there is no name field. */
export type NameOptions = { mode: PickerNames; showName?: boolean };

/** `runAt` is when the pick's week posts; `count` is how many picks that week has already. */
export function pickForm(
  item: Item,
  week: { runAt: number; count: number },
  note = '',
  names?: NameOptions,
  postingOff = false,
): FormSpec {
  const showName = names && names.mode !== 'never' ? (names.showName ?? defaultShowName(names.mode)) : null;
  const fields = [noteField(note)];
  if (showName !== null) fields.push(nameField(showName));
  const goesOut = postingOff ? POSTING_OFF : `Goes out ${formatRun(week.runAt)}.`;
  return {
    name: 'pickForm',
    form: {
      title: 'Add to mod picks',
      description: [...tooLongLine(note), sentence(itemLine(item)), goesOut, spotsLeft(week.count)].join('\n'),
      fields,
      acceptLabel: 'Add to picks',
      cancelLabel: 'Cancel',
    },
    data: showName === null ? { note } : { note, showName },
  };
}

/** `editor` is the username of the mod opening the form; the name field shows only to the pick's own mod. */
export type EditNameOptions = { mode: PickerNames; editor: string; showName?: boolean };

/** Where the pick is: the week still open for picks, a week whose post is up, or a week that never posted. */
export type PickPlace = { kind: 'open'; count: number } | { kind: 'posted' | 'waiting'; week: string };

const placeLine = (place: PickPlace): string =>
  place.kind === 'open'
    ? spotsLeft(place.count)
    : place.kind === 'posted'
      ? `In the ${place.week} post. Saving updates it.`
      : `Picked for the ${place.week} post, which didn't go out. It joins the next post with room.`;

export function editPickForm(
  item: Item,
  pick: Pick,
  place: PickPlace,
  note: string = pick.note,
  names?: EditNameOptions,
): FormSpec {
  const own = !!names && names.editor !== '' && names.editor.toLowerCase() === pick.by.toLowerCase();
  const showName = names && names.mode !== 'never' && own ? (names.showName ?? pick.showName) : null;
  const fields: FormField[] = [noteField(note)];
  if (showName !== null) fields.push(nameField(showName));
  fields.push({
    type: 'boolean',
    name: 'drop',
    label: place.kind === 'posted' ? 'Take this pick out of the post' : 'Take it out of the picks',
    helpText: pick.commentId
      ? "Its card comes off the post and the app's comment on it is deleted."
      : place.kind === 'posted'
        ? 'Its card comes off the post.'
        : "It won't go in the post.",
    defaultValue: false,
  });
  const description = [...tooLongLine(note), sentence(itemLine(item)), `Picked by u/${pick.by} on ${formatDay(pick.at)}.`];
  const changed = changedLine(pick);
  if (changed) description.push(changed);
  description.push(placeLine(place));
  return {
    name: 'editPickForm',
    form: {
      title: 'Already in mod picks',
      description: description.join('\n'),
      fields,
      acceptLabel: 'Save',
      cancelLabel: 'Cancel',
    },
    data: showName === null ? { note, drop: false } : { note, showName, drop: false },
  };
}

export function optionLabel(n: number, item: Item, hasNote: boolean): string {
  const base =
    item.kind === 'post'
      ? `${n}. "${cut(item.title, 60)}" by u/${item.author}`
      : `${n}. Comment by u/${item.author} on "${cut(item.title, 45)}"`;
  return hasNote ? `${base} (note)` : base;
}

export function lastRunLine(now: number, record: WeekRecord | null, postingOff = false): string | null {
  if (!record) return null;
  if (record.outcome === 'off') return postingOff ? null : `Posting was off, so nothing posted ${formatDay(lastRunAt(now))}.`;
  if (record.outcome === 'unpinned') {
    return "Last week's post went up, but Reddit didn't pin it.";
  }
  if (record.outcome === 'empty') {
    return `No picks last week, so nothing posted ${formatDay(lastRunAt(now))}.`;
  }
  if (record.outcome === 'failed') {
    const retryAt = lastRunAt(now) + RETRY_DELAY_MS;
    const next =
      !postingOff && now < retryAt
        ? `The app tries once more ${formatRun(retryAt)}.`
        : 'Picks are kept and join the next post.';
    return `Monday's post failed: ${record.reason ?? 'unknown'}. ${next}`;
  }
  return null;
}

export type WeekFormInput = {
  now: number;
  /** The week open for picks: next week's once this week's post is up. */
  weekKey: string;
  live: PickWithItem[];
  aiOn: boolean;
  intro: string;
  reminders: string;
  subredditName: string;
  creditAuthors?: boolean;
  lastWeek: WeekRecord | null;
  /** Picks in earlier weeks that didn't post. The weekly run adds them to the next post that has room. */
  waiting?: number;
  /** Whether this mod may take out a pick made by `by`; the drop list offers only those. All when left out. */
  canDrop?: (by: string) => boolean;
  /** The team's picker-name setting, so the preview shows the names the post will. */
  pickerNames?: PickerNames;
  /** The team switched the Monday post off. */
  postingOff?: boolean;
};

export const AI_PLACEHOLDER = '(written by AI when the post goes out)';

type PreviewInput = {
  weekKey: string;
  through?: string;
  live: PickWithItem[];
  aiOn: boolean;
  intro: string;
  reminders: string;
  subredditName: string;
  creditAuthors?: boolean;
  pickerNames?: PickerNames;
};

function previewField(input: PreviewInput): FormField {
  const { weekKey, through, intro, reminders, subredditName } = input;
  const items: RenderItem[] = input.live.map((l) => ({
    ...l.item,
    note: l.pick.note,
    summary: l.pick.summary?.trim() || (input.aiOn && !l.pick.note.trim() ? AI_PLACEHOLDER : ''),
    by: l.pick.by,
    showName: l.pick.showName,
  }));
  return {
    type: 'paragraph',
    name: 'preview',
    label: 'Preview of the post',
    disabled: true,
    lineHeight: 6,
    defaultValue: previewText(
      { weekKey, through, intro, items, reminders, subredditName },
      input.creditAuthors === true,
      input.pickerNames,
    ),
  };
}

/** Where the post will be pinned, read when the form opens. Null when the pinned posts couldn't be read. */
export type PinPlan = { slot: PinSlot; takesLast: boolean; replaces: string | null };

export type PostNowInput = PreviewInput & { title: string; pin: PinPlan | null; comments: boolean; creditAuthors?: boolean };

/** The confirm step of Mod picks: post now. */
export function postNowForm(input: PostNowInput): FormSpec {
  const lines = [sentence(`Posts ${picks(input.live.length)} to r/${input.subredditName} as "${cut(input.title, 80)}"`)];
  const { pin } = input;
  if (pin?.takesLast) lines.push("Takes the last picks post's pinned spot.");
  else if (pin) {
    const spot = `Pins in the ${pin.slot === 1 ? 'first' : 'second'} spot`;
    lines.push(pin.replaces ? sentence(`${spot}, replacing "${cut(pin.replaces, 40)}"`) : `${spot}.`);
  }
  if (!pin) lines.push("Couldn't check the pinned posts. This may unpin one, or go up unpinned.");
  if (input.comments) lines.push('The app comments on each pick, and Reddit notifies the authors.');
  else if (input.creditAuthors) lines.push('Reddit notifies the authors.');
  lines.push("One post a week: new picks go in next week's post.");
  lines.push('It can take half a minute.');
  return {
    name: 'postNowForm',
    form: {
      title: 'Post mod picks now?',
      description: lines.join('\n'),
      fields: [previewField(input)],
      acceptLabel: 'Post now',
      cancelLabel: 'Cancel',
    },
  };
}

export function weekForm(input: WeekFormInput): FormSpec {
  const { now, live, aiOn } = input;
  const off = input.postingOff === true;
  const { weekKey } = input;
  const early = weekKey !== pickWeek(now);
  const lines: string[] = early ? ["This week's post is up."] : [];
  if (live.length) {
    const withNote = live.filter((l) => l.pick.note.trim()).length;
    const without = live.length - withNote;
    lines.push(
      `${off ? POSTING_OFF : `Posts ${formatRun(runAtForWeek(weekKey))}.`} ${picks(live.length)} so far. ${spotsLeft(live.length)}`,
    );
    lines.push(
      aiOn
        ? `Picks with a mod note: ${withNote}. AI will summarize: ${without}.`
        : without === 0
          ? `Picks with a mod note: ${withNote}.`
          : `No AI summaries (turned off, or no Gemini key): ${picks(without)} without a note will show the title only.`,
    );
  } else {
    if (off) lines.push(POSTING_OFF);
    lines.push(`No picks yet. Use Add to mod picks on any post or comment. ${spotsLeft(0)}`);
  }
  // Once this week's post is up it took a failed Monday's picks along, so that line would be wrong.
  const last = early ? null : lastRunLine(now, input.lastWeek, off);
  if (last) lines.push(last);
  if (input.waiting) lines.push(waitingLine(input.waiting));

  const fields: FormField[] = [];
  const droppable = input.canDrop ? live.filter((l) => input.canDrop!(l.pick.by)) : live;
  if (droppable.length) {
    fields.push({
      type: 'select',
      name: 'dropIds',
      label: 'Take out of these picks',
      helpText:
        'Check any you want out. Removed or deleted posts and comments drop out on their own.',
      multiSelect: true,
      required: false,
      options: droppable.map((l) => ({
        label: optionLabel(live.indexOf(l) + 1, l.item, Boolean(l.pick.note.trim())),
        value: dropValue(weekKey, l.item.id),
      })),
    });
  }
  if (live.length) {
    fields.push(previewField(input));
  }

  const form: FormSpec['form'] = {
    title: early ? 'Mod picks: next week' : 'Mod picks: this week',
    description: lines.join('\n'),
    fields,
    acceptLabel: live.length ? 'Save' : 'Close',
  };
  if (live.length) form.cancelLabel = 'Close';
  return { name: 'weekForm', form };
}
