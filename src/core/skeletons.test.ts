import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seeAllLabel, skeletonCount } from '../client/skeletons.ts';

test('skeleton count follows the pick count, 1 to 3', () => {
  assert.equal(skeletonCount(1), 1);
  assert.equal(skeletonCount(2), 2);
  assert.equal(skeletonCount(3), 3);
  assert.equal(skeletonCount(25), 3);
  assert.equal(skeletonCount(0), 1);
  assert.equal(skeletonCount(null), 3);
});

test('see-all label uses the singular for one pick', () => {
  assert.equal(seeAllLabel(1, false), 'See the pick');
  assert.equal(seeAllLabel(1, true), 'See the pick and reminders');
  assert.equal(seeAllLabel(4, false), 'See all 4 picks');
  assert.equal(seeAllLabel(4, true), 'See all 4 picks and reminders');
});
