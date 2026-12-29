import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseSlot, parsePinSlot } from './sticky.ts';

test("last week's post is still pinned: the new one takes the spot it holds now, whatever the setting", () => {
  assert.equal(chooseSlot(['t3_last', 't3_mod'], 't3_last', 2), 1);
  assert.equal(chooseSlot(['t3_mod', 't3_last'], 't3_last', 1), 2);
});

test('otherwise it takes the spot the team chose, held or free', () => {
  assert.equal(chooseSlot(['t3_a', 't3_b'], 't3_last', 1), 1);
  assert.equal(chooseSlot(['t3_a', 't3_b'], 't3_last', 2), 2);
  assert.equal(chooseSlot([], null, 2), 2);
  assert.equal(chooseSlot(['t3_a', 't3_b', 't3_last'], 't3_last', 2), 2);
});

test('the pin setting: second unless it says first', () => {
  assert.equal(parsePinSlot('first'), 1);
  assert.equal(parsePinSlot(['first']), 1);
  for (const v of ['second', ['second'], undefined, '', 3]) assert.equal(parsePinSlot(v), 2);
});
