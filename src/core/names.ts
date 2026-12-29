/** The team setting `pickerNames`. */
export type PickerNames = 'choose-hidden' | 'choose-shown' | 'never';

/** What "Show my name on this pick" starts as. */
export function defaultShowName(mode: PickerNames): boolean {
  return mode === 'choose-shown';
}

/** The bare username to print after "picked by", or '' when no name shows. Never has a `u/`. */
export function pickedByName(pick: { by: string; showName: boolean }, mode: PickerNames): string {
  if (mode === 'never' || !pick.showName) return '';
  return pick.by.replace(/^\/?u\//i, '').trim();
}

/** Reads the setting's stored value; anything unknown is the default, 'choose-hidden'. */
export function parsePickerNames(value: unknown): PickerNames {
  const v = Array.isArray(value) ? value[0] : value;
  return v === 'choose-shown' || v === 'never' ? v : 'choose-hidden';
}
