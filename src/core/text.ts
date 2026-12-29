/** Unchanged when it fits, else the first n - 1 characters, trimmed, plus an ellipsis. */
export function cut(s: string, n: number): string {
  if (s.length <= n) return s;
  return s.slice(0, n - 1).trim() + '…';
}

/** Cut to at most `max` characters, backing up to the last whitespace. No ellipsis. */
export function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  // If the character after the cut is whitespace, the head ends on a whole word.
  if (/\s/.test(s.charAt(max))) return head.trimEnd();
  const lastSpace = head.search(/\s\S*$/);
  return (lastSpace > 0 ? head.slice(0, lastSpace) : head).trimEnd();
}

/** Collapse every run of whitespace, newlines included, to one space. */
export function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Backslash-escape the markdown characters that would break a link title. */
export function esc(s: string): string {
  return s.replace(/[\\[\]*_`]/g, (ch) => '\\' + ch);
}

/** The reminders setting as a list: split on ';', trimmed, empties dropped. */
export function splitReminders(s: string): string[] {
  return s
    .split(';')
    .map((r) => r.trim())
    .filter(Boolean);
}
