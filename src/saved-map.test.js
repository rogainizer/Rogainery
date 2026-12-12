import test from 'node:test';
import assert from 'node:assert/strict';
import { FOREST_BOUNDARY_POINTS, applyLakeLayout, createCourse, elevation, forestBoundary, lakeLayoutError, prepareContourEdits } from './course.js';
import { readMapData, saveMapData } from './saved-map.js';
import { DEFAULT_SPEED_SETTINGS } from './speed-settings.js';

const settings = { seed: 12345, size: 800, hills: 1, forest: 1, controls: 6, duration: 5 };

test('saved maps preserve edited tracks, controls, start and generator settings without routes', () => {
  const course = createCourse(settings);
  course.positionMapPenalty = 7;
  course.speedSettings.walking = 3.5;
  course.speedSettings.forest = 40;
  course.start.x += 2;
  course.tracks.pop();
  course.controls.pop();
  course.controls[0].number = 20;
  course.controls[0].found = true;
  course.forestEdits[0] = forestBoundary(course, 0).map(point => ({ x: point.x + 3, z: point.z }));
  let newLake;
  for (let x = -300; x <= 300 && !newLake; x += 50) for (let z = -300; z <= 300 && !newLake; z += 50) {
    const center = { x, z };
    const boundary = Array.from({ length: FOREST_BOUNDARY_POINTS }, (_, i) => ({
      x: x + 15 * Math.cos(i * Math.PI * 2 / FOREST_BOUNDARY_POINTS),
      z: z + 15 * Math.sin(i * Math.PI * 2 / FOREST_BOUNDARY_POINTS)
    }));
    const candidate = [...course.lakeLayout, { source: null, center, boundary }];
    if (!lakeLayoutError(course, candidate)) newLake = candidate;
  }
  assert.ok(newLake);
  applyLakeLayout(course, newLake);
  const edit = { level: 10, source: { x: -320, z: -30 }, target: { x: -315, z: -30 } };
  course.contourEdits = prepareContourEdits(course, [edit]);
  const saved = saveMapData(course);
  const loaded = readMapData(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(loaded, { settings, positionMapPenalty: 7, speedSettings: course.speedSettings, contourEdits: [edit], tracks: saved.tracks, forestEdits: saved.forestEdits, lakeLayout: saved.lakeLayout, layout: saved.layout });
  const restored = createCourse(loaded.settings);
  applyLakeLayout(restored, loaded.lakeLayout);
  restored.contourEdits = prepareContourEdits(restored, loaded.contourEdits);
  assert.equal(elevation(restored, edit.target.x, edit.target.z), elevation(course, edit.target.x, edit.target.z));
  assert.equal(loaded.layout.controls.length, 5);
  assert.ok(!('found' in loaded.layout.controls[0]));
  assert.deepEqual(createCourse(loaded.settings).peaks, course.peaks);
  const slightDifference = structuredClone(saved);
  slightDifference.terrain.peaks[0].x += 1e-10;
  assert.doesNotThrow(() => readMapData(slightDifference));
  const legacy = { ...saved };
  delete legacy.forestEdits;
  delete legacy.lakeLayout;
  delete legacy.speedSettings;
  delete legacy.contourEdits;
  delete legacy.positionMapPenalty;
  assert.ok(readMapData(legacy).forestEdits.every(boundary => boundary === null));
  assert.deepEqual(readMapData(legacy).lakeLayout, createCourse(settings).lakeLayout);
  assert.deepEqual(readMapData(legacy).speedSettings, DEFAULT_SPEED_SETTINGS);
  assert.deepEqual(readMapData(legacy).contourEdits, []);
  assert.equal(readMapData(legacy).positionMapPenalty, 2);
});

test('invalid saved maps are rejected before they can replace the current map', () => {
  const saved = saveMapData(createCourse(settings));
  assert.throws(() => readMapData({ ...saved, version: 2 }), /supported/i);
  assert.throws(() => readMapData({ ...saved, settings: { ...settings, size: 999 } }), /settings/i);
  assert.throws(() => readMapData({ ...saved, terrain: { ...saved.terrain, peaks: [] } }), /terrain/i);
  assert.throws(() => readMapData({ ...saved, tracks: [[{ x: 0, z: 0 }]] }), /tracks/i);
  assert.throws(() => readMapData({ ...saved, forestEdits: [] }), /forest/i);
  assert.throws(() => readMapData({ ...saved, lakeLayout: [{ source: null, boundary: null }] }), /lake/i);
  assert.throws(() => readMapData({ ...saved, layout: { ...saved.layout, controls: [saved.layout.controls[0], saved.layout.controls[0]] } }), /controls/i);
  assert.throws(() => readMapData({ ...saved, layout: null }), /controls/i);
  assert.throws(() => readMapData({ ...saved, speedSettings: { ...saved.speedSettings, walking: -1 } }), /speed/i);
  assert.throws(() => readMapData({ ...saved, speedSettings: { ...saved.speedSettings, map: 90, compass: 20 } }), /speed/i);
  for (const penalty of [-1, 0.5, 1441, null, '2']) {
    assert.throws(() => readMapData({ ...saved, positionMapPenalty: penalty }), /penalty/i);
  }
  assert.equal(readMapData({ ...saved, positionMapPenalty: 0 }).positionMapPenalty, 0);
  assert.throws(() => readMapData({ ...saved, contourEdits: [{ level: 20, source: null }] }), /contour/i);
});
