import { weekLabel } from './week.ts';

export type Validation = { success: true } | { success: false; error: string };

export type KeyCheck = 'ok' | 'rejected' | 'model' | 'unreachable';

export const KEY_MESSAGES: Record<Exclude<KeyCheck, 'ok'>, string> = {
  rejected: "Gemini didn't accept this key. Check it was copied whole, then save again.",
  model: "This key can't use the model you picked. Pick the other model or use a different key.",
  unreachable: "Couldn't reach Gemini to check the key. Save again in a minute, or leave the key blank.",
};

// The longest label a {week} can become.
const LONGEST_LABEL = weekLabel('2026-12-28');

export function validateTitle(value: string | undefined): Validation {
  const v = (value ?? '').trim();
  if (!v) return { success: false, error: "The title can't be empty." };
  if (v.split('{week}').join(LONGEST_LABEL).length > 300) {
    return { success: false, error: 'Reddit titles stop at 300 characters.' };
  }
  return { success: true };
}

export function keyResult(check: KeyCheck): Validation {
  if (check === 'ok') return { success: true };
  return { success: false, error: KEY_MESSAGES[check] };
}
