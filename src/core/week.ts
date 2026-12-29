import { RUN_DAY_UTC, RUN_HOUR_UTC } from './config.ts';

const DAY = 24 * 3600 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Latest Monday 14:00:00 UTC at or before `now`. */
export function lastRunAt(now: number): number {
  const d = new Date(now);
  const daysBack = (d.getUTCDay() - RUN_DAY_UTC + 7) % 7;
  let run = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysBack, RUN_HOUR_UTC);
  if (run > now) run -= 7 * DAY;
  return run;
}

/** First Monday 14:00:00 UTC strictly after `now`. */
export function nextRunAt(now: number): number {
  return lastRunAt(now) + 7 * DAY;
}

function ymd(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${d.getUTCFullYear()}-${mm}-${dd}`;
}

/** The Monday (UTC, YYYY-MM-DD) seven days before the run's Monday. */
export function weekKeyForRun(runAt: number): string {
  const d = new Date(runAt);
  return ymd(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - 7));
}

/** The week key seven days before `weekKey`. */
export function prevWeekKey(weekKey: string): string {
  const [y, m, d] = weekKey.split('-').map(Number) as [number, number, number];
  return ymd(Date.UTC(y, m - 1, d - 7));
}

/** The week key seven days after `weekKey`. */
export function nextWeekKey(weekKey: string): string {
  const [y, m, d] = weekKey.split('-').map(Number) as [number, number, number];
  return ymd(Date.UTC(y, m - 1, d + 7));
}

/** When the Monday run for `weekKey` is due. */
export function runAtForWeek(weekKey: string): number {
  const [y, m, d] = weekKey.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d + 7, RUN_HOUR_UTC);
}

/**
 * The weeks picks can be stored in, newest first: the one after the current week (where picks go once
 * the current week's post is up), the current one, and those before it, `count` + 1 in all.
 */
export function recentWeeks(now: number, count: number): string[] {
  const out: string[] = [];
  for (let wk = nextWeekKey(pickWeek(now)); out.length <= count; wk = prevWeekKey(wk)) out.push(wk);
  return out;
}

/** The week whose Monday run comes next after `at`. */
export function pickWeek(at: number): string {
  return weekKeyForRun(nextRunAt(at));
}

/** The day in New York at `ms`, as YYYY-MM-DD. */
export function dayOf(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms));
}

/**
 * "Nov 30 to Dec 6"; "Dec 28, 2026 to Jan 3, 2027" when the week crosses Jan 1. `through` (YYYY-MM-DD)
 * ends it on an earlier day, for a post that went up before the week was over.
 */
export function weekLabel(weekKey: string, through?: string): string {
  const [y, m, d] = weekKey.split('-').map(Number) as [number, number, number];
  const start = new Date(Date.UTC(y, m - 1, d));
  const last = Date.UTC(y, m - 1, d + 6);
  const end = new Date(through ? Math.min(last, Math.max(start.getTime(), Date.parse(through))) : last);
  const part = (x: Date, withYear: boolean) =>
    `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}${withYear ? `, ${x.getUTCFullYear()}` : ''}`;
  const crossesYear = start.getUTCFullYear() !== end.getUTCFullYear();
  if (end.getTime() === start.getTime()) return part(start, false);
  return `${part(start, crossesYear)} to ${part(end, crossesYear)}`;
}

function nyParts(ms: number): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(ms));
  const out: Record<string, string> = {};
  for (const p of parts) out[p.type] = p.value;
  return out;
}

/** "Mon Dec 7, 9:00am ET" */
export function formatRun(ms: number): string {
  const p = nyParts(ms);
  const period = (p['dayPeriod'] ?? '').toLowerCase();
  return `${p['weekday']} ${p['month']} ${p['day']}, ${p['hour']}:${p['minute']}${period} ET`;
}

/** "Wed Dec 2" */
export function formatDay(ms: number): string {
  const p = nyParts(ms);
  return `${p['weekday']} ${p['month']} ${p['day']}`;
}
