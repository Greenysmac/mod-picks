import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultShowName, parsePickerNames, pickedByName } from './names.ts';

test('defaultShowName is true only for choose-shown', () => {
  assert.equal(defaultShowName('choose-hidden'), false);
  assert.equal(defaultShowName('choose-shown'), true);
  assert.equal(defaultShowName('never'), false);
});

test('pickedByName shows the bare name only when the pick allows it and the team does', () => {
  const shown = { by: 'modann', showName: true };
  const hidden = { by: 'modann', showName: false };
  assert.equal(pickedByName(shown, 'choose-hidden'), 'modann');
  assert.equal(pickedByName(shown, 'choose-shown'), 'modann');
  assert.equal(pickedByName(shown, 'never'), '');
  assert.equal(pickedByName(hidden, 'choose-hidden'), '');
  assert.equal(pickedByName(hidden, 'choose-shown'), '');
});

test('pickedByName never returns a u/ prefix', () => {
  assert.equal(pickedByName({ by: 'u/modann', showName: true }, 'choose-shown'), 'modann');
});

test('parsePickerNames takes a string or a one-item array and defaults safely', () => {
  assert.equal(parsePickerNames('never'), 'never');
  assert.equal(parsePickerNames(['choose-shown']), 'choose-shown');
  assert.equal(parsePickerNames(undefined), 'choose-hidden');
  assert.equal(parsePickerNames('junk'), 'choose-hidden');
});
