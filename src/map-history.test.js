import test from 'node:test';
import assert from 'node:assert/strict';
import { createMapHistory } from './map-history.js';

test('undo restores changes in reverse order and ignores unchanged commands', () => {
  const history = createMapHistory();
  history.record({ tracks: [1] }, { tracks: [1, 2] });
  history.record({ tracks: [1, 2] }, { tracks: [1, 2] });
  history.record({ tracks: [1, 2] }, { tracks: [1, 2, 3] });
  assert.deepEqual(history.undo(), { tracks: [1, 2] });
  assert.deepEqual(history.undo(), { tracks: [1] });
  assert.equal(history.undo(), undefined);
});

test('history limits retained changes and clears when changing maps', () => {
  const history = createMapHistory(2);
  history.record({ value: 1 }, { value: 2 });
  history.record({ value: 2 }, { value: 3 });
  history.record({ value: 3 }, { value: 4 });
  assert.deepEqual(history.undo(), { value: 3 });
  assert.deepEqual(history.undo(), { value: 2 });
  assert.equal(history.undo(), undefined);
  history.record({ value: 4 }, { value: 5 });
  history.clear();
  assert.equal(history.undo(), undefined);
});
