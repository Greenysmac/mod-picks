import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest, classifyStatus, cleanLine, modelForKeyCheck, normalizeModel, parseResponse, pickKey } from './ai.ts';
import type { Item } from './config.ts';

const item = (n: number, over: Partial<Item> = {}): Item => ({
  id: `t3_real${n}`,
  kind: 'post',
  postId: `t3_real${n}`,
  title: `Title ${n}`,
  author: `author${n}`,
  url: `https://www.reddit.com/r/x/comments/real${n}/`,
  excerpt: `Excerpt ${n}`,
  ...over,
});

const reply = (summaries: unknown) => ({
  candidates: [{ content: { parts: [{ text: JSON.stringify({ summaries }) }] } }],
});

test('buildRequest cuts title and excerpt, uses local ids, carries the schema', () => {
  const { body, ids } = buildRequest([
    item(1, { title: 'T'.repeat(400), excerpt: 'e'.repeat(900) }),
    item(2, { kind: 'comment' }),
  ]);
  assert.deepEqual(ids, { p1: 't3_real1', p2: 't3_real2' });
  const text: string = (body as any).contents[0].parts[0].text;
  assert.ok(text.startsWith('Items:\n'));
  const sent = JSON.parse(text.slice('Items:\n'.length));
  assert.equal(sent[0].id, 'p1');
  assert.equal(sent[0].title.length, 300);
  assert.equal(sent[0].excerpt.length, 600);
  assert.equal(sent[1].kind, 'comment');
  assert.ok(!text.includes('real1'));
  assert.ok(!text.includes('author1'));
  const gc = (body as any).generationConfig;
  assert.equal(gc.responseMimeType, 'application/json');
  assert.equal(gc.temperature, 0.2);
  assert.equal(gc.maxOutputTokens, 4096);
  assert.deepEqual(gc.responseSchema.required, ['summaries']);
  assert.ok((body as any).systemInstruction.parts[0].text.startsWith('You write one-line summaries'));
});

test('parseResponse: good reply maps to real ids', () => {
  const ids = { p1: 't3_real1', p2: 't3_real2' };
  const out = parseResponse(
    reply([
      { id: 'p1', line: 'Shows a node tree for matching two cameras.' },
      { id: 'p2', line: 'Explains monitor probes.' },
    ]),
    ids,
  );
  assert.equal(out.get('t3_real1'), 'Shows a node tree for matching two cameras.');
  assert.equal(out.get('t3_real2'), 'Explains monitor probes.');
});

test('parseResponse: malformed replies give an empty map', () => {
  const ids = { p1: 't3_real1' };
  assert.equal(parseResponse(null, ids).size, 0);
  assert.equal(parseResponse({}, ids).size, 0);
  assert.equal(parseResponse({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }, ids).size, 0);
  assert.equal(parseResponse({ candidates: [{ content: { parts: [{ text: '{"summaries":5}' }] } }] }, ids).size, 0);
});

test('parseResponse: extra ids are ignored, missing ids have no line', () => {
  const ids = { p1: 't3_real1', p2: 't3_real2' };
  const out = parseResponse(
    reply([
      { id: 'p1', line: 'A line.' },
      { id: 'p9', line: 'Not sent.' },
      { id: 'constructor', line: 'Not sent either.' },
    ]),
    ids,
  );
  assert.deepEqual([...out.keys()], ['t3_real1']);
});

test('parseResponse: joins parts and drops empty or hype lines', () => {
  const ids = { p1: 'a', p2: 'b' };
  const json = {
    candidates: [
      {
        content: {
          parts: [
            { text: '{"summaries":[{"id":"p1","line":"" },' },
            { text: '{"id":"p2","line":"An amazing result."}]}' },
          ],
        },
      },
    ],
  };
  assert.equal(parseResponse(json, ids).size, 0);
});

test('cleanLine cuts to 20 words', () => {
  const words = Array.from({ length: 30 }, (_, i) => `w${i + 1}`).join(' ');
  assert.equal(cleanLine(words).split(' ').length, 20);
});

test('cleanLine cuts to 160 characters on a word boundary', () => {
  const line = Array.from({ length: 20 }, () => 'abcdefghij').join(' ');
  const out = cleanLine(line);
  assert.ok(out.length <= 160);
  assert.ok(!out.endsWith(' '));
  assert.ok(out.split(' ').every((w) => w === 'abcdefghij'));
});

test('cleanLine strips a link, a username and markdown', () => {
  assert.equal(
    cleanLine('See https://example.com/x for what u/someone and r/colorists said about **LUTs** in `Resolve` (v19) #grading'),
    'See for what and said about LUTs in Resolve v19 grading',
  );
});

test('cleanLine drops hype, "This post" and empty lines', () => {
  assert.equal(cleanLine('An amazing walkthrough of grading.'), '');
  assert.equal(cleanLine('A must-read guide.'), '');
  assert.equal(cleanLine('This post covers LUTs.'), '');
  assert.equal(cleanLine('this comment covers LUTs.'), '');
  assert.equal(cleanLine('   '), '');
  assert.equal(cleanLine('Covers a certain epically long topic.'), 'Covers a certain epically long topic.');
});

test('classifyStatus', () => {
  assert.equal(classifyStatus(200, ''), 'ok');
  assert.equal(classifyStatus(400, 'API key not valid. Please pass a valid API key.'), 'rejected');
  assert.equal(classifyStatus(400, 'api KEY expired'), 'rejected');
  assert.equal(classifyStatus(400, 'Bad request body'), 'unreachable');
  assert.equal(classifyStatus(401, ''), 'rejected');
  assert.equal(classifyStatus(403, ''), 'rejected');
  assert.equal(classifyStatus(404, ''), 'model');
  assert.equal(classifyStatus(429, ''), 'unreachable');
  assert.equal(classifyStatus(500, ''), 'unreachable');
});

test('pickKey blank and set', () => {
  assert.equal(pickKey(undefined), '');
  assert.equal(pickKey('   '), '');
  assert.equal(pickKey('  abc  '), 'abc');
});

test('model normalizing', () => {
  assert.equal(normalizeModel('gemini-3.8-flash'), 'gemini-3.8-flash');
  assert.equal(normalizeModel(['gemini-3.8-flash']), 'gemini-3.8-flash');
  assert.equal(normalizeModel('nonsense'), 'gemini-4-hydrogen');
  assert.equal(normalizeModel(undefined), 'gemini-4-hydrogen');
  assert.equal(normalizeModel([]), 'gemini-4-hydrogen');
});

test('key check uses the model chosen in the same save', () => {
  assert.equal(modelForKeyCheck({ value: 'k', geminiModel: 'gemini-3.8-flash' }, 'gemini-4-hydrogen'), 'gemini-3.8-flash');
  assert.equal(modelForKeyCheck({ value: 'k', values: { geminiModel: ['gemini-3.8-flash'] } }, 'gemini-4-hydrogen'), 'gemini-3.8-flash');
  assert.equal(modelForKeyCheck({ value: 'k', settings: { geminiModel: 'gemini-4-hydrogen' } }, 'gemini-3.8-flash'), 'gemini-4-hydrogen');
});

test('key check falls back to the saved model only when the save carries none', () => {
  assert.equal(modelForKeyCheck({ value: 'k' }, 'gemini-3.8-flash'), 'gemini-3.8-flash');
  assert.equal(modelForKeyCheck({ value: 'k', geminiModel: '' }, ['gemini-3.8-flash']), 'gemini-3.8-flash');
  assert.equal(modelForKeyCheck({ value: 'k' }, undefined), 'gemini-4-hydrogen');
  assert.equal(modelForKeyCheck(null, undefined), 'gemini-4-hydrogen');
});
