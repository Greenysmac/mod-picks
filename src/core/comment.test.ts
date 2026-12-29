import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickedCommentText } from './comment.ts';

const url = 'https://www.reddit.com/r/colorists/comments/zzz/mod_picks/';

test('a post pick says post, a comment pick says comment', () => {
  assert.equal(
    pickedCommentText('post', 'Mod picks (Dec 14 to Dec 20)', url),
    `This post was picked by the mod team for [Mod picks (Dec 14 to Dec 20)](${url}).`,
  );
  assert.ok(pickedCommentText('comment', 'T', url).startsWith('This comment was picked by the mod team for '));
});

test('brackets in the title are escaped', () => {
  assert.ok(pickedCommentText('post', 'Picks [week 3]', url).includes('[Picks \\[week 3\\]]('));
});

test('it is one line', () => {
  assert.ok(!pickedCommentText('post', 'T', url).includes('\n'));
});
