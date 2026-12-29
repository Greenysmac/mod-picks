import { Hono } from 'hono';
import { context, scheduler } from '@devvit/web/server';
import type { TaskRequest, TaskResponse } from '@devvit/web/server';
import * as gemini from '../adapters/gemini.ts';
import * as reddit from '../adapters/reddit.ts';
import * as store from '../adapters/store.ts';
import { RETRY_DELAY_MS } from '../core/config.ts';
import { migrateQuietly } from '../core/migrate.ts';
import { refreshOldest, republishStale, runWeekly } from '../core/weekly.ts';
import type { WeeklyDeps } from '../core/weekly.ts';
import { readSettings } from './settings.ts';

export function buildDeps(): WeeklyDeps {
  return {
    now: () => Date.now(),
    subredditName: context.subredditName,
    store: {
      getPicks: store.getPicks,
      putPicks: store.putPicks,
      patchPick: store.patchPick,
      delPicks: store.delPicks,
      claimWeek: store.claimWeek,
      releaseWeek: store.releaseWeek,
      getWeek: store.getWeek,
      setWeek: store.setWeek,
      getLast: store.getLast,
      setLast: store.setLast,
      setCards: store.setCards,
      isStale: store.isStale,
      markStale: store.markStale,
      clearStale: store.clearStale,
      staleWeeks: store.staleWeeks,
    },
    reddit: {
      resolve: reddit.resolve,
      submit: reddit.submit,
      distinguish: reddit.distinguish,
      update: reddit.update,
      exists: reddit.exists,
      commentOnPick: reddit.commentOnPick,
      deleteComment: reddit.deleteComment,
      pin: reddit.pin,
    },
    ai: { summarize: gemini.summarize },
    settings: readSettings,
    // The scheduler's job options have no `id`, so the one-off retry is not named.
    scheduleRetry: async (job) => {
      await scheduler.runJob({ name: 'retry', data: { attempt: 2, updateOnly: job.updateOnly === true }, runAt: new Date(job.runAt) });
    },
  };
}

/** Moves picks from the old single hash into their weeks. A failure must not stop the run. */
export const migrate = () => migrateQuietly(store.migrateOldPicks);

const app = new Hono();

app.post('/weekly', async (c) => {
  const since = Date.now();
  await migrate();
  const deps = buildDeps();
  // Book the second try before starting: a run Reddit cuts off at 30 seconds can't book its own. When the
  // first try worked, the second finds the week done and does nothing.
  let attempt = 2;
  try {
    await deps.scheduleRetry({ id: 'retry', runAt: Date.now() + RETRY_DELAY_MS });
  } catch (e) {
    attempt = 1; // a failed run books it itself
    console.error(`weekly: could not book the second try (${e instanceof Error ? e.name : 'Error'})`);
  }
  const { outcome } = await runWeekly(deps, { attempt, since });
  // One line a run, so `devvit logs` shows whether Monday happened.
  console.log(`weekly: ${outcome}`);
  // Published weeks whose update did not go through earlier.
  await republishStale(buildDeps(), since);
  return c.json<TaskResponse>({ status: 'ok' } as TaskResponse);
});

app.post('/retry', async (c) => {
  const since = Date.now();
  await migrate();
  let attempt = 2;
  let updateOnly = false;
  try {
    const body = await c.req.json<TaskRequest>();
    const data = body?.data as { attempt?: unknown; updateOnly?: unknown } | undefined;
    const n = Number(data?.attempt);
    if (Number.isInteger(n) && n > 0) attempt = n;
    updateOnly = data?.updateOnly === true;
  } catch {
    // no body: use the default
  }
  if (!updateOnly) {
    const { outcome } = await runWeekly(buildDeps(), { attempt, since });
    console.log(`weekly retry: ${outcome}`);
  }
  await republishStale(buildDeps(), since);
  return c.json<TaskResponse>({ status: 'ok' } as TaskResponse);
});

/** Once a day: check the two published posts that waited longest against what is on Reddit now. */
app.post('/refresh', async (c) => {
  await migrate();
  const done = await refreshOldest(buildDeps(), 2);
  console.log(`refresh: checked ${done.length} published posts`);
  return c.json<TaskResponse>({ status: 'ok' } as TaskResponse);
});

export default app;
