import assert from 'node:assert/strict';
import { test } from 'node:test';
import { touchHint } from '../lib/tools.ts';

test('drawing by touch says what the next tap does', () => {
  assert.match(touchHint('trend', 0, false), /Point 1 of 2/);
  assert.match(touchHint('trend', 1, false), /Point 2 of 2/);
  assert.match(touchHint('trend', 1, true), /place it here/);
  assert.match(touchHint('hline', 0, false), /Tap the chart/);
  assert.match(touchHint('path', 2, true), /add this point/);
  assert.equal(touchHint('brush', 0, false), 'Press and draw');
});
