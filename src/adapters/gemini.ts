import { TEST_BODY, buildRequest, classifyStatus, geminiUrl, parseResponse } from '../core/ai.ts';
import type { Item } from '../core/config.ts';
import type { KeyCheck } from '../core/validate.ts';

function headers(key: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': key };
}

/** One call for the whole list. Any failure gives an empty map and logs the status code only. */
export async function summarize(items: Item[], key: string, model: string): Promise<Map<string, string>> {
  const { body, ids } = buildRequest(items);
  try {
    const res = await fetch(geminiUrl(model), {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify(body),
      // Reddit stops the whole run at 30 seconds; a slow answer must leave time to post without it.
      signal: AbortSignal.timeout(14000),
    });
    if (res.status !== 200) {
      console.error(`gemini summary status ${res.status}`);
      return new Map();
    }
    return parseResponse(await res.json(), ids);
  } catch (e) {
    console.error(`gemini summary failed: ${e instanceof Error ? e.name : 'Error'}`);
    return new Map();
  }
}

/** One small test call for the settings page. */
export async function checkKey(key: string, model: string): Promise<KeyCheck> {
  try {
    const res = await fetch(geminiUrl(model), {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify(TEST_BODY),
      signal: AbortSignal.timeout(10000),
    });
    const text = res.status === 400 ? await res.text() : '';
    return classifyStatus(res.status, text);
  } catch {
    return 'unreachable';
  }
}
