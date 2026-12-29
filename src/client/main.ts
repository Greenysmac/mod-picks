import {
  addWebViewModeListener,
  context,
  exitExpandedMode,
  getWebViewMode,
  navigateTo,
  requestExpandedMode,
  showForm,
  showToast,
} from '@devvit/web/client';
import { seeAllLabel, skeletonCount } from './skeletons.ts';

// Mirrors the server's CardsData (src/core/cards.ts). Client code never imports server code.
type Card = {
  pickId: string;
  pickedBy: string;
  kind: 'post' | 'comment';
  title: string;
  author: string;
  url: string;
  note: string;
  summary: string;
};
type CardsData = {
  v: 1;
  weekKey: string;
  week: string;
  intro: string;
  reminders: string[];
  cards: Card[];
  subredditName: string;
  hasSummary: boolean;
};
// Mirrors EditablePick in src/core/me.ts.
type Editable = {
  by: string;
  at: number;
  editedBy?: string;
  editedAt?: number;
  note: string;
  showName: boolean;
  hasComment: boolean;
};
type Me = { isMod: boolean; username: string; showNameAllowed: boolean; stale: boolean; editable: Record<string, Editable> };
type Header = { week: string; count: number | null };
type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'missing' } | { kind: 'ready'; data: CardsData };

const NOTE_MAX = 200; // mirrors NOTE_MAX in src/core/config.ts
const ME_TIMEOUT_MS = 3000;
const NO_ME: Me = { isMod: false, username: '', showNameAllowed: false, stale: false, editable: {} };
let me: Me = NO_ME;
const saving = new Set<string>();

const app = document.getElementById('app') as HTMLElement;
const BUTTON_SPACE = 52; // 44 px button plus 8 px gap
let state: State = { kind: 'loading' };
let header: Header = readHeader();

function readHeader(): Header {
  const pd = context.postData as { week?: unknown; count?: unknown } | undefined;
  const week = typeof pd?.week === 'string' ? pd.week : '';
  const count = typeof pd?.count === 'number' ? pd.count : null;
  return { week, count };
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function countText(): string {
  if (state.kind === 'missing') return header.week ? `Mod picks from ${header.week}` : 'Mod picks';
  const n = state.kind === 'ready' ? state.data.cards.length : header.count;
  const week = state.kind === 'ready' ? state.data.week : header.week;
  if (!n) return week ? `Mod picks from ${week}` : 'Mod picks';
  const base = `${n} ${plural(n, 'pick', 'picks')}`;
  return week ? `${base} from ${week}` : base;
}

function chevron(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'chev');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M6 3l5 5-5 5');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.75');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function cardEl(card: Card, index: number): HTMLLIElement {
  const li = el('li', 'card');
  const meta = el('p', 'meta');
  const who = el('span', 'who');
  who.appendChild(el('span', 'num', String(index + 1)));
  who.appendChild(document.createTextNode(`${card.kind === 'comment' ? 'Comment' : 'Post'} by ${card.author}`));
  if (card.pickedBy) {
    who.appendChild(document.createTextNode(', '));
    who.appendChild(el('span', 'picker', `picked by ${card.pickedBy}`));
  }
  meta.appendChild(who);
  meta.appendChild(chevron());
  li.appendChild(meta);

  const title = el('p', 'title');
  const link = el('a', undefined, card.kind === 'comment' ? `On: ${card.title}` : card.title);
  link.href = card.url;
  link.addEventListener('click', (e) => {
    e.preventDefault();
    navigateTo(card.url);
  });
  title.appendChild(link);
  title.id = `title-${index}`;
  li.appendChild(title);

  if (card.note) {
    const note = el('p', 'note');
    note.appendChild(el('span', 'label', 'Mod note'));
    note.appendChild(el('span', 'note-text', card.note));
    li.appendChild(note);
  } else if (card.summary) {
    const note = el('p', 'note ai');
    note.appendChild(el('span', 'label', 'AI summary'));
    note.appendChild(el('span', 'note-text', card.summary));
    li.appendChild(note);
  }
  const mine = me.isMod ? me.editable[card.pickId] : undefined;
  if (mine) {
    const busy = saving.has(card.pickId);
    const edit = el('button', 'edit', busy ? 'Saving' : 'Edit');
    edit.type = 'button';
    edit.disabled = busy;
    edit.dataset.pick = card.pickId;
    edit.setAttribute('aria-label', busy ? `Saving pick ${index + 1}` : `Edit pick ${index + 1}`);
    edit.setAttribute('aria-describedby', title.id);
    edit.addEventListener('click', (e) => {
      e.stopPropagation();
      void editPick(card, mine);
    });
    li.appendChild(edit);
  }
  return li;
}

function formatDay(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(ms))
    .replace(',', '');
}

function cut(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1).trim() + '…';
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Reddit's form runs the lines together, so each needs its own full stop. Same as `sentence` on the server. */
function sentence(line: string): string {
  if (/[.!?…]"$/.test(line)) return line;
  return line.endsWith('"') ? `${line.slice(0, -1)}."` : `${line}.`;
}

function itemLine(card: Card): string {
  const author = `u/${card.author.replace(/^u\//, '')}`;
  return card.kind === 'post'
    ? `"${cut(card.title, 80)}" by ${author}`
    : `Comment by ${author} on "${cut(card.title, 80)}"`;
}

function formDescription(card: Card, pick: Editable, note: string): string {
  const n = oneLine(note).length;
  const lines = [...(n > NOTE_MAX ? [noteTooLong(n)] : []), sentence(itemLine(card)), `Picked by u/${pick.by} on ${formatDay(pick.at)}.`];
  if (pick.editedBy && pick.editedAt !== undefined) lines.push(`Changed by u/${pick.editedBy} on ${formatDay(pick.editedAt)}.`);
  return lines.join('\n');
}

const MSG = {
  saved: 'Pick saved. The post is updated.',
  notPublished: "Saved, but the post isn't updated yet. Edit it again in a few minutes to retry.",
  noChanges: 'No changes.',
  onlyMods: 'Only mods can change picks.',
  gone: 'This pick is already gone. The cards are reloaded.',
  failed: "Couldn't save the pick. Try again in a minute.",
};
const noteTooLong = (n: number) => `Keep the note to ${NOTE_MAX} characters. You're at ${n}.`;
const noPermission = (by: string) => `u/${by} picked this. Changing someone else's pick needs the Posts permission.`;

/** Puts keyboard focus back on this pick's Edit, or on the next card's link when the pick is gone. */
function refocus(pickId: string, index: number): void {
  const edit = app.querySelector<HTMLElement>(`.edit[data-pick="${CSS.escape(pickId)}"]`);
  if (edit) return edit.focus();
  const links = app.querySelectorAll<HTMLElement>('.cards .card a');
  (links[index] ?? links[links.length - 1])?.focus();
}

async function editPick(card: Card, pick: Editable, draft?: string): Promise<void> {
  // The name field is the picker's own choice, and only when the team allows names.
  const own = pick.by.toLowerCase() === me.username.toLowerCase() && me.showNameAllowed;
  const fields: Array<Record<string, unknown>> = [
    {
      type: 'paragraph',
      name: 'note',
      label: 'Why this one? (optional)',
      placeholder: 'One sentence for the community',
      helpText:
        `Up to ${NOTE_MAX} characters, shown in the post as written. Left blank, the post shows a one-line AI summary if your team set a Gemini key, otherwise just the title.`,
      lineHeight: 3,
      required: false,
      defaultValue: draft ?? pick.note,
    },
  ];
  if (own) {
    fields.push({
      type: 'boolean',
      name: 'showName',
      label: 'Show my name on this pick',
      helpText: `On: this card says "picked by ${me.username}", with no u/, so no one is notified. Off: only other mods can see you picked it.`,
      defaultValue: pick.showName,
    });
  }
  fields.push({
    type: 'boolean',
    name: 'drop',
    label: 'Take this pick out of the post',
    helpText: pick.hasComment
      ? "Its card comes off the post and the app's comment on it is deleted."
      : 'Its card comes off the post.',
    defaultValue: false,
  });
  let result;
  try {
    result = await showForm({
      title: 'Edit this pick',
      description: formDescription(card, pick, draft ?? pick.note),
      fields,
      acceptLabel: 'Save',
      cancelLabel: 'Cancel',
    } as never);
  } catch {
    return;
  }
  if (result.action !== 'SUBMITTED') return;
  const v = result.values as { note?: unknown; showName?: unknown; drop?: unknown };
  const rawNote = typeof v.note === 'string' ? v.note : '';
  const note = oneLine(rawNote);
  const drop = v.drop === true;
  const showName = own && typeof v.showName === 'boolean' ? v.showName : undefined;
  if (!drop && note.length > NOTE_MAX) {
    showToast(noteTooLong(note.length));
    return editPick(card, pick, rawNote);
  }
  // On a week marked for republish, saving without changes is the retry.
  if (!drop && !me.stale && note === pick.note && (showName === undefined || showName === pick.showName)) {
    showToast({ text: MSG.noChanges, appearance: 'neutral' });
    return;
  }
  const index = state.kind === 'ready' ? state.data.cards.findIndex((c) => c.pickId === card.pickId) : 0;
  saving.add(card.pickId);
  render();
  refocus(card.pickId, index);
  try {
    const body: Record<string, unknown> = { pickId: card.pickId, note, drop };
    if (showName !== undefined) body.showName = showName;
    const res = await fetch('/api/picks/edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.status === 202) {
      showToast({ text: MSG.notPublished, appearance: 'neutral' });
    } else if (res.ok) {
      const left = state.kind === 'ready' ? state.data.cards.length - 1 : 0;
      showToast({
        text: drop ? `Taken out of the post. It has ${left < 1 ? 'no picks' : left === 1 ? '1 pick' : `${left} picks`} now.` : MSG.saved,
        appearance: 'success',
      });
    } else if (res.status === 403) {
      const j = (await res.json().catch(() => ({}))) as { result?: string };
      showToast({ text: j.result === 'forbidden' ? noPermission(pick.by) : MSG.onlyMods, appearance: 'neutral' });
    } else if (res.status === 404) {
      showToast({ text: MSG.gone, appearance: 'neutral' });
    } else if (res.status === 400) {
      showToast({ text: noteTooLong(note.length), appearance: 'neutral' });
    } else {
      showToast({ text: MSG.failed, appearance: 'neutral' });
    }
  } catch {
    showToast({ text: MSG.failed, appearance: 'neutral' });
  } finally {
    saving.delete(card.pickId);
  }
  await load(true);
  refocus(card.pickId, Math.max(index, 0));
}

function headEl(expanded: boolean): HTMLElement {
  const head = el('div', 'head');
  head.appendChild(el('h2', 'count', countText()));
  if (expanded) {
    const close = el('button', 'text', 'Close');
    close.type = 'button';
    close.addEventListener('click', (e) => exitExpandedMode(e));
    head.appendChild(close);
  }
  return head;
}

function skeletons(): HTMLElement {
  const list = el('ol', 'cards');
  list.setAttribute('aria-hidden', 'true');
  app.appendChild(el('p', 'sr-only', 'Loading the picks')).setAttribute('role', 'status');
  for (let i = 0; i < skeletonCount(header.count); i++) list.appendChild(el('li', 'card skeleton'));
  return list;
}

function messageBlock(text: string, retry: boolean): HTMLElement {
  const box = el('div', 'card');
  box.appendChild(el('p', 'message', text));
  if (retry) {
    const b = el('button', undefined, 'Try again');
    b.type = 'button';
    b.addEventListener('click', () => void load());
    box.appendChild(b);
  }
  return box;
}

function footerText(data: CardsData): string {
  const base = `Picked by the r/${data.subredditName} mod team with the Mod picks from last week app.`;
  return data.hasSummary ? `Lines marked AI summary are written by AI. ${base}` : base;
}

function render(): void {
  const expanded = getWebViewMode() === 'expanded';
  app.className = `app ${expanded ? 'expanded' : 'inline'}`;
  app.replaceChildren();
  app.appendChild(headEl(expanded));

  if (state.kind === 'loading') {
    app.appendChild(skeletons());
    return;
  }
  if (state.kind === 'error') {
    app.appendChild(messageBlock("Couldn't load the picks.", true));
    return;
  }
  if (state.kind === 'missing' || state.data.cards.length === 0) {
    app.appendChild(messageBlock('No picks to show in this post.', false));
    return;
  }

  const data = state.data;
  // Inline, the intro would be cut mid-word on phones; it shows in the expanded view.
  if (expanded && data.intro) app.appendChild(el('p', 'intro', data.intro));
  const list = el('ol', me.isMod ? 'cards mod' : 'cards');
  list.setAttribute('role', 'list');
  const items = data.cards.map((c, i) => cardEl(c, i));
  items.forEach((li) => list.appendChild(li));
  app.appendChild(list);

  if (expanded) {
    document.documentElement.style.overflow = '';
    if (data.reminders.length > 0) {
      const box = el('section', 'reminders');
      box.appendChild(el('h3', undefined, 'Reminders'));
      const ul = el('ul');
      data.reminders.forEach((r) => ul.appendChild(el('li', undefined, r)));
      box.appendChild(ul);
      app.appendChild(box);
    }
    app.appendChild(el('p', 'footer', footerText(data)));
    return;
  }

  // Inline: whole cards only, as many as fit above the button.
  const hasReminders = data.reminders.length > 0;
  const total = data.cards.length;
  document.documentElement.style.overflow = 'hidden';
  const bottoms = (limit: number, margin = 8): number => {
    let shown = 0;
    items.forEach((li) => {
      li.hidden = false;
    });
    items.forEach((li) => {
      const r = li.getBoundingClientRect();
      if (r.bottom + margin <= limit && shown === items.indexOf(li)) shown++;
    });
    return shown;
  };
  let fit = bottoms(window.innerHeight, 16);
  let label = '';
  if (fit < total) {
    fit = Math.max(bottoms(window.innerHeight - BUTTON_SPACE), 0);
    label = seeAllLabel(total, hasReminders);
  } else if (hasReminders) {
    // All cards fit; leave room for the button, and drop cards if it would not fit.
    fit = bottoms(window.innerHeight - BUTTON_SPACE);
    label = fit < total ? seeAllLabel(total, true) : 'See reminders';
  }
  fit = Math.max(fit, 1); // never a post with only a button
  items.forEach((li, i) => {
    li.hidden = i >= fit;
  });
  if (label) {
    const b = el('button', 'wide', label);
    b.type = 'button';
    b.addEventListener('click', (e) => requestExpandedMode(e, 'default'));
    app.appendChild(b);
  }
}

// The post goes up a moment before its cards are stored, so an early 404 is retried.
const MISSING_RETRIES_MS = [1000, 2000, 4000];

async function fetchCards(): Promise<Response> {
  let res = await fetch('/api/cards');
  for (const wait of MISSING_RETRIES_MS) {
    if (res.status !== 404) break;
    await new Promise((r) => setTimeout(r, wait));
    res = await fetch('/api/cards');
  }
  return res;
}

/** One failed answer would hide a mod's Edit buttons until a reload, so a server error is asked once more. */
async function fetchMe(again = true): Promise<Me> {
  try {
    const res = await fetch('/api/me', { signal: AbortSignal.timeout(ME_TIMEOUT_MS) });
    if (res.status >= 500 && again) return await fetchMe(false);
    if (!res.ok) return NO_ME;
    const j = (await res.json()) as {
      isMod?: boolean;
      username?: string;
      showNameAllowed?: boolean;
      stale?: boolean;
      editable?: Record<string, Editable>;
    };
    if (j.isMod !== true || typeof j.username !== 'string' || !j.editable) return NO_ME;
    return {
      isMod: true,
      username: j.username,
      showNameAllowed: j.showNameAllowed === true,
      stale: j.stale === true,
      editable: j.editable,
    };
  } catch {
    return NO_ME;
  }
}

// `quiet` reloads without skeletons and keeps the scroll position.
async function load(quiet = false): Promise<void> {
  const scroll = window.scrollY;
  if (!quiet) {
    state = { kind: 'loading' };
    render();
  }
  try {
    const [res, who] = await Promise.all([fetchCards(), fetchMe()]);
    me = who;
    if (res.status === 404) {
      state = { kind: 'missing' };
    } else if (!res.ok) {
      state = { kind: 'error' };
    } else {
      const data = (await res.json()) as CardsData;
      state = data && Array.isArray(data.cards) ? { kind: 'ready', data } : { kind: 'missing' };
    }
  } catch {
    state = { kind: 'error' };
  }
  render();
  if (quiet) window.scrollTo(0, scroll);
}

addWebViewModeListener(() => render());
window.addEventListener('resize', () => {
  if (getWebViewMode() === 'inline' && state.kind === 'ready') render();
});
header = readHeader();
void load();
