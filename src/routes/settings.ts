import { Hono } from 'hono';
import { settings } from '@devvit/web/server';
import type { SettingsValidationRequest, SettingsValidationResponse } from '@devvit/web/shared';
import { checkKey } from '../adapters/gemini.ts';
import { modelForKeyCheck, pickKey } from '../core/ai.ts';
import { parsePickerNames } from '../core/names.ts';
import { parsePinSlot } from '../core/sticky.ts';
import { keyResult, validateTitle } from '../core/validate.ts';
import type { WeeklySettings } from '../core/weekly.ts';

/** Reads the subreddit's settings. */
export async function readSettings(): Promise<WeeklySettings> {
  const [postTitle, intro, reminders, aiSummaries, geminiKey, geminiModel, creditAuthors, pickerNames, pickComments, postMondays, pinSlot] = await Promise.all([
    settings.get<string>('postTitle'),
    settings.get<string>('intro'),
    settings.get<string>('reminders'),
    settings.get<boolean>('aiSummaries'),
    settings.get<string>('geminiKey'),
    settings.get<string | string[]>('geminiModel'),
    settings.get<boolean>('creditAuthors'),
    settings.get<string | string[]>('pickerNames'),
    settings.get<boolean>('pickComments'),
    settings.get<boolean>('postMondays'),
    settings.get<string | string[]>('pinSlot'),
  ]);
  return {
    postTitle: postTitle ?? '',
    intro: intro ?? '',
    reminders: reminders ?? '',
    aiSummaries: aiSummaries !== false,
    geminiKey: typeof geminiKey === 'string' ? geminiKey : '',
    geminiModel,
    creditAuthors: creditAuthors === true,
    pickerNames: parsePickerNames(pickerNames),
    pickComments: pickComments !== false,
    postMondays: postMondays !== false,
    pinSlot: parsePinSlot(pinSlot),
  };
}

const app = new Hono();

app.post('/validate-title', async (c) => {
  const { value } = await c.req.json<SettingsValidationRequest<string>>();
  return c.json<SettingsValidationResponse>(validateTitle(value));
});

app.post('/validate-key', async (c) => {
  try {
    const request = await c.req.json<SettingsValidationRequest<string>>();
    const key = pickKey(request.value);
    if (!key) return c.json<SettingsValidationResponse>({ success: true });
    const model = modelForKeyCheck(request, await settings.get<string | string[]>('geminiModel'));
    return c.json<SettingsValidationResponse>(keyResult(await checkKey(key, model)));
  } catch (e) {
    console.error(`validate-key failed: ${e instanceof Error ? e.name : 'Error'}`);
    return c.json<SettingsValidationResponse>(keyResult('unreachable'));
  }
});

export default app;
