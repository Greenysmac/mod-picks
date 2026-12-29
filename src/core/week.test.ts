import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDay, formatRun, lastRunAt, nextRunAt, pickWeek, weekKeyForRun, weekLabel } from './week.ts';

const MON_1400 = Date.UTC(2026, 11, 7, 14, 0, 0); // Mon 2026-12-07 14:00 UTC
const WEEK = 7 * 24 * 3600 * 1000;

test('lastRunAt and nextRunAt at Monday 13:59:59', () => {
  const now = MON_1400 - 1000;
  assert.equal(lastRunAt(now), MON_1400 - WEEK);
  assert.equal(nextRunAt(now), MON_1400);
});

test('lastRunAt and nextRunAt at Monday 14:00:00', () => {
  assert.equal(lastRunAt(MON_1400), MON_1400);
  assert.equal(nextRunAt(MON_1400), MON_1400 + WEEK);
});

test('lastRunAt and nextRunAt on a Sunday', () => {
  const sunday = Date.UTC(2026, 11, 6, 21, 53, 0);
  assert.equal(new Date(sunday).getUTCDay(), 0);
  assert.equal(lastRunAt(sunday), MON_1400 - WEEK);
  assert.equal(nextRunAt(sunday), MON_1400);
});

test('lastRunAt early Monday before 14:00 belongs to the previous week', () => {
  const now = Date.UTC(2026, 11, 7, 3, 0, 0);
  assert.equal(lastRunAt(now), MON_1400 - WEEK);
});

test('weekKeyForRun', () => {
  assert.equal(weekKeyForRun(MON_1400), '2026-11-30');
  assert.equal(weekKeyForRun(Date.UTC(2027, 0, 4, 14)), '2026-12-28');
});

test('weekLabel across a month, inside one, and across the year', () => {
  assert.equal(weekLabel('2026-11-30'), 'Nov 30 to Dec 6');
  assert.equal(weekLabel('2026-12-07'), 'Dec 7 to Dec 13');
  assert.equal(weekLabel('2026-12-28'), 'Dec 28, 2026 to Jan 3, 2027');
});

test('formatRun in winter and summer', () => {
  assert.equal(formatRun(MON_1400), 'Mon Dec 7, 9:00am ET');
  assert.equal(formatRun(Date.UTC(2026, 6, 6, 14)), 'Mon Jul 6, 10:00am ET');
});

test('formatDay', () => {
  assert.equal(formatDay(Date.UTC(2026, 11, 2, 17)), 'Wed Dec 2');
});

test('a cron delivered 30 s early still lands on that Monday', () => {
  const early = MON_1400 - 30 * 1000;
  const runAt = lastRunAt(early + 5 * 60 * 1000);
  assert.equal(runAt, MON_1400);
  assert.equal(weekKeyForRun(runAt), '2026-11-30');
});

test('pickWeek: a pick belongs to the week of the next Monday run', () => {
  assert.equal(pickWeek(Date.UTC(2026, 11, 2, 17)), '2026-11-30'); // Wed Dec 2 -> run Dec 7
  assert.equal(pickWeek(MON_1400 - 1000), '2026-11-30'); // just before the run
  assert.equal(pickWeek(MON_1400), '2026-12-07'); // at the run, the next week starts
  assert.equal(pickWeek(Date.UTC(2026, 11, 24, 19)), '2026-12-21');
});
