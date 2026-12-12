import test from 'node:test';
import assert from 'node:assert/strict';
import { contourHandlePoints, drawContourPaths, drawMapContours, traceContours } from './contours.js';

test('contours follow the correct elevations as continuous paths across cell boundaries', () => {
  const values = Array.from({ length: 36 }, (_, i) => 2 * (i % 6) + 3 * Math.floor(i / 6));
  const contours = traceContours(values, 6, 6);
  assert.deepEqual(contours.map(contour => contour.level), [10, 20]);
  for (const contour of contours) {
    assert.equal(contour.closed, false);
    for (const point of contour.points) {
      assert.ok(Math.abs(2 * point.x + 3 * point.y - contour.level) < 1e-10);
    }
    for (let i = 1; i < contour.points.length; i++) {
      assert.ok(Math.hypot(contour.points[i].x - contour.points[i - 1].x, contour.points[i].y - contour.points[i - 1].y) <= Math.SQRT2);
    }
    const first = contour.points[0];
    const last = contour.points.at(-1);
    assert.ok([first, last].every(point => point.x === 0 || point.x === 5 || point.y === 0 || point.y === 5));
  }
});

test('closed hills are traced as loops and rendered with smooth connected curves', () => {
  const values = Array.from({ length: 25 }, (_, i) => 25 - 5 * ((i % 5 - 2) ** 2 + (Math.floor(i / 5) - 2) ** 2));
  const contours = traceContours(values, 5, 5);
  assert.deepEqual(contours.map(contour => contour.level), [10, 20]);
  assert.ok(contours.every(contour => contour.closed && contour.points.length >= 4));
  const operations = [];
  const context = Object.fromEntries(['beginPath', 'moveTo', 'quadraticCurveTo', 'lineTo', 'closePath', 'stroke']
    .map(name => [name, (...args) => operations.push({ name, args })]));
  drawContourPaths(context, contours, 4);
  assert.equal(operations.filter(operation => operation.name === 'stroke').length, 1);
  assert.equal(operations.filter(operation => operation.name === 'closePath').length, 2);
  assert.equal(operations.filter(operation => operation.name === 'quadraticCurveTo').length,
    contours.reduce((total, contour) => total + contour.points.length, 0));
});

test('saddle contours choose the correct connected regions without crossing', () => {
  const edgePairs = values => traceContours(values, 2, 2).map(contour =>
    contour.points.map(point => point.y === 0 ? 'top' : point.y === 1 ? 'bottom' : point.x === 0 ? 'left' : 'right').sort().join('-')).sort();
  assert.deepEqual(edgePairs([13, 9, 9, 13]), ['bottom-left', 'right-top']);
  assert.deepEqual(edgePairs([11, 7, 7, 11]), ['bottom-right', 'left-top']);
});

test('50 metre index contours are drawn thicker than ordinary contours', () => {
  const strokes = [];
  const context = Object.fromEntries(['beginPath', 'moveTo', 'quadraticCurveTo', 'lineTo', 'closePath']
    .map(name => [name, () => {}]));
  context.stroke = () => strokes.push(context.lineWidth);
  drawMapContours(context, [{ level: 10, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
    { level: 50, points: [{ x: 0, y: 1 }, { x: 1, y: 2 }] }], 1);
  assert.deepEqual(strokes, [2, 3]);
});

test('contour editing points follow open and closed lines at regular intervals', () => {
  const open = { points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 6 }], closed: false };
  const actual = contourHandlePoints(open, 4);
  const expected = [{ x: 5 / 3, y: 0 }, { x: 4, y: 1 }, { x: 4, y: 13 / 3 }];
  assert.equal(actual.length, expected.length);
  actual.forEach((point, index) => {
    assert.ok(Math.hypot(point.x - expected[index].x, point.y - expected[index].y) < 1e-10);
  });
  const closed = { points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], closed: true };
  assert.deepEqual(contourHandlePoints(closed, 4), closed.points);
  assert.deepEqual(contourHandlePoints({ points: [{ x: 0, y: 0 }], closed: false }, 4), []);
});
