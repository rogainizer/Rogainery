import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { CLIFF_BLEND_WIDTH, FOREST_BOUNDARY_POINTS, TRACK_HALF_WIDTH, applyLakeLayout, cliffElevation, controlLayoutError, controlPoints, copyLakeLayout, createCourse, crossesCliff, elevation, forestBoundary, forestValidationError, formatTime, groveBoundaryPoint, inForest, inGrove, inLake, lakeBoundary, lakeLayoutError, lakeShorePoint, movementSpeed, onTrack, prepareContourEdits, punchControl, recordTrackPoint, scoreResult, trackValidationError, waterState } from './course.js';
import { createForest, moveAroundTrunks } from './trees.js';
import { DEFAULT_SPEED_SETTINGS, speedSettingsError } from './speed-settings.js';

const settings = { seed: 1234, size: 1200, hills: 1, forest: 1, controls: 10, duration: 15 };

test('generation is deterministic, places controls apart, and respects settings', () => {
  const course = createCourse(settings);
  assert.deepEqual(course, createCourse(settings));
  assert.equal(course.controls.length, 10);
  for (const [index, control] of course.controls.entries()) {
    assert.ok(Math.abs(control.x) < course.size / 2 && Math.abs(control.z) < course.size / 2);
    for (const other of [course.start, ...course.controls.slice(0, index)]) {
      assert.ok(Math.hypot(control.x - other.x, control.z - other.z) > course.size * 0.1);
    }
  }
  assert.equal(elevation(course, 50, 50), elevation(createCourse(settings), 50, 50));
  assert.equal(inForest(course, course.groves[0].x, course.groves[0].z), true);
});

test('edited tracks must have usable geometry and stay clear of cliffs and map edges', () => {
  const course = { size: 800, cliffs: [{ start: { x: 0, z: -30 }, end: { x: 0, z: 30 } }] };
  assert.equal(trackValidationError(course, []), null);
  assert.equal(trackValidationError(course, [[{ x: 10, z: 0 }, { x: 20, z: 0 }]]), null);
  assert.match(trackValidationError(course, [[{ x: -10, z: 0 }, { x: 10, z: 0 }]]), /cliffs/i);
  assert.match(trackValidationError(course, [[{ x: 10, z: 0 }, { x: 10, z: 0 }]]), /apart/i);
  assert.match(trackValidationError(course, [[{ x: 399, z: 0 }, { x: 390, z: 0 }]]), /inside/i);
  assert.match(trackValidationError(course, [[{ x: NaN, z: 0 }, { x: 20, z: 0 }]]), /inside/i);
});

test('edited controls require unique numbers and clear, separated positions', () => {
  const course = { size: 800, cliffs: [{ start: { x: 0, z: -30 }, end: { x: 0, z: 30 } }] };
  const start = { x: -100, z: 0 };
  const controls = [{ x: 100, z: 0, number: 20 }, { x: 124, z: 0, number: 110 }];
  assert.equal(controlLayoutError(course, start, controls), null);
  assert.equal(controlLayoutError(course, start, []), null);
  assert.match(controlLayoutError(course, start, [controls[0], { ...controls[1], number: 20 }]), /unique/i);
  for (const number of [19, 111, 20.5]) {
    assert.match(controlLayoutError(course, start, [{ ...controls[0], number }]), /whole numbers/i);
  }
  assert.match(controlLayoutError(course, start, [{ ...controls[0], x: 399 }]), /inside/i);
  assert.match(controlLayoutError(course, { x: NaN, z: 0 }, controls), /inside/i);
  assert.match(controlLayoutError(course, { x: 10, z: 0 }, controls), /cliff/i);
  assert.match(controlLayoutError(course, start, [{ ...controls[0], x: 4 }]), /cliff/i);
  assert.match(controlLayoutError(course, start, [{ ...controls[0], x: -77 }]), /apart/i);
  assert.match(controlLayoutError(course, start, [controls[0], { ...controls[1], x: 123 }]), /apart/i);
  assert.match(controlLayoutError(course, start, Array(92).fill(controls[0])), /91/i);
});

test('generated courses are valid editable layouts and retain their original control setting', () => {
  for (const controls of [6, 10, 15]) {
    for (const seed of [0, 1234, 98765]) {
      const course = createCourse({ ...settings, seed, controls });
      assert.equal(controlLayoutError(course, course.start, course.controls), null);
      course.controls.pop();
      assert.equal(course.generatedControls, controls);
    }
  }
});

test('forest and uphill terrain slow the player and exhaustion prevents running', () => {
  const open = movementSpeed({ running: false, stamina: 100, forest: false, slope: 0 });
  assert.ok(movementSpeed({ running: false, stamina: 100, forest: true, slope: 0 }) < open);
  assert.ok(movementSpeed({ running: false, stamina: 100, forest: false, slope: 0.2 }) < open);
  assert.equal(movementSpeed({ running: true, stamina: 0, forest: false, slope: 0 }), open);
});

test('moving a contour reshapes terrain without moving or crossing adjacent contour levels', () => {
  const course = { size: 800, peaks: [{ x: 0, z: 0, radius: 80, height: 80 }], cliffs: [], lakes: [], contourEdits: [] };
  const xAt = height => 80 * Math.sqrt(-Math.log(height / 80));
  const source = { x: xAt(50), z: 0 };
  const edit = { level: 50, source, target: { x: source.x + 8, z: 0 } };
  const adjacent = [40, 60].map(height => ({ x: xAt(height), height }));
  const edited = { ...course, contourEdits: prepareContourEdits(course, [edit]) };
  assert.ok(Math.abs(elevation(edited, edit.target.x, 0) - 50) < 1e-10);
  assert.ok(Math.abs(elevation(edited, source.x, 0) - 50) > 0.1);
  for (const point of adjacent) assert.ok(Math.abs(elevation(edited, point.x, 0) - point.height) < 1e-10);
  for (let x = 35; x <= 85; x += 0.25) {
    const before = elevation(course, x, 0), after = elevation(edited, x, 0);
    for (const level of [10, 20, 30, 40, 60, 70]) {
      assert.equal(Math.sign(before - level), Math.sign(after - level));
    }
  }
  assert.throws(() => prepareContourEdits(course, [{ ...edit, target: { x: source.x + 25, z: 0 } }]), /another contour/i);
  assert.throws(() => prepareContourEdits({ ...course, cliffs: [{ start: { x: 65, z: -10 }, end: { x: 65, z: 10 }, height: 5 }] }, [edit]), /cliffs/i);
});

test('configured speeds apply to walking, running, terrain, hills and combined aids', () => {
  const speedSettings = { ...DEFAULT_SPEED_SETTINGS, walking: 4, running: 8, forest: 50, track: 200,
    wading: 60, swimming: 50, uphill: 100, uphillMinimum: 20, map: 20, assistedMap: 40, compass: 15, watch: 5 };
  assert.equal(speedSettingsError(speedSettings), null);
  const options = { running: false, stamina: 100, forest: false, slope: 0, speedSettings, multiplier: 2 };
  assert.equal(movementSpeed(options), 8);
  assert.equal(movementSpeed({ ...options, running: true }), 16);
  assert.equal(movementSpeed({ ...options, running: true, stamina: 0 }), 8);
  assert.equal(movementSpeed({ ...options, forest: true }), 4);
  assert.equal(movementSpeed({ ...options, forest: true, track: true }), 16);
  assert.ok(Math.abs(movementSpeed({ ...options, water: true, swimming: true }) - 2.4) < 1e-10);
  assert.ok(Math.abs(movementSpeed({ ...options, slope: 0.25 }) - 6) < 1e-10);
  assert.ok(Math.abs(movementSpeed({ ...options, slope: 2 }) - 1.6) < 1e-10);
  assert.ok(Math.abs(movementSpeed({ ...options, map: true, assistedMap: true, compass: true, time: true }) - 3.2) < 1e-10);
  assert.match(speedSettingsError({ ...speedSettings, assistedMap: 90 }), /100%/);
  assert.match(speedSettingsError({ ...speedSettings, walking: Infinity }), /walking/i);
});

test('generated forest boundaries are irregular and match forest membership', () => {
  const course = createCourse(settings);
  const grove = course.groves[0];
  const radii = [];
  for (let i = 0; i < 32; i++) {
    const angle = i * Math.PI * 2 / 32;
    let inside = 0;
    let outside = grove.radius * 2;
    for (let step = 0; step < 20; step++) {
      const distance = (inside + outside) / 2;
      const x = grove.x + Math.cos(angle) * distance;
      const z = grove.z + Math.sin(angle) * distance;
      if (inGrove(grove, x, z)) inside = distance;
      else outside = distance;
    }
    radii.push(inside);
    const x = grove.x + Math.cos(angle) * inside * 0.99;
    const z = grove.z + Math.sin(angle) * inside * 0.99;
    assert.ok(inForest(course, x, z));
  }
  assert.ok(Math.max(...radii) - Math.min(...radii) > grove.radius * 0.25);
  assert.ok(radii.some((radius, index) => Math.abs(radius - radii[(index + 16) % 32]) > grove.radius * 0.15));
});

test('forest boundary coordinates match the movement and tree-placement boundary', () => {
  const course = createCourse(settings);
  for (const grove of course.groves) {
    for (let i = 0; i < 128; i++) {
      const angle = i * Math.PI * 2 / 128;
      const inside = groveBoundaryPoint(grove, angle, 0.999);
      const outside = groveBoundaryPoint(grove, angle, 1.001);
      assert.equal(inGrove(grove, inside.x, inside.z), true);
      assert.equal(inGrove(grove, outside.x, outside.z), false);
    }
  }
});

test('reshaped forest boundaries update terrain membership and add or remove trees', () => {
  const course = createCourse(settings);
  const grove = { ...course.groves[0], x: 0, z: 0, radius: 100, scaleX: 1, scaleZ: 1, cos: 1, sin: 0 };
  course.groves = [grove];
  course.forestEdits = [null];
  course.tracks = [];
  course.lakes = [];
  course.start = { x: -500, z: -500 };
  const before = createForest(course, () => 0);
  const boundary = forestBoundary(course, 0).map(point => ({ x: point.x + 90, z: point.z }));
  assert.equal(forestValidationError(course, [boundary]), null);
  course.forestEdits = [boundary];
  const after = createForest(course, () => 0);
  const originalTrees = before.userData.trunks;
  const editedTrees = after.userData.trunks;
  assert.ok(originalTrees.some(tree => !inForest(course, tree.x, tree.z)));
  assert.ok(editedTrees.some(tree => !inGrove(grove, tree.x, tree.z)));
  assert.ok(editedTrees.every(tree => inForest(course, tree.x, tree.z)));
  const beforeSet = new Set(originalTrees.map(tree => `${tree.x},${tree.z}`));
  assert.ok(editedTrees.some(tree => beforeSet.has(`${tree.x},${tree.z}`)));
  const invalid = structuredClone(boundary);
  [invalid[0], invalid[32]] = [invalid[32], invalid[0]];
  assert.match(forestValidationError(course, [invalid]), /cross/i);
  assert.match(forestValidationError(course, []), /forest/i);
  for (const forest of [before, after]) forest.traverse(object => {
    if (object.geometry) object.geometry.dispose();
    if (object.material) {
      if (object.material.map) object.material.map.dispose();
      object.material.dispose();
    }
  });
});

test('forest trees are varied, deterministic, and placed in mapped groves', () => {
  const course = createCourse(settings);
  const forest = createForest(course);
  const again = createForest(course);
  const trunks = forest.getObjectByName('tree trunks');
  assert.ok(trunks.count >= 1430, `Expected a denser forest, got ${trunks.count} trees`);
  assert.equal(forest.userData.trunks.length, trunks.count);
  const crowns = forest.children.filter(child => child.name.endsWith('foliage'));
  assert.ok(crowns.filter(child => child.name === 'conifer foliage').some(child => child.count > 0));
  assert.ok(crowns.filter(child => child.name === 'broadleaf foliage').some(child => child.count > 0));
  assert.equal(crowns.reduce((sum, child) => sum + child.count, 0), trunks.count);
  assert.deepEqual(trunks.instanceMatrix.array, again.getObjectByName('tree trunks').instanceMatrix.array);
  const position = new Vector3();
  const matrix = new Matrix4();
  const heights = new Set();
  for (let i = 0; i < trunks.count; i++) {
    trunks.getMatrixAt(i, matrix);
    position.setFromMatrixPosition(matrix);
    const collider = forest.userData.trunks[i];
    assert.ok(Math.hypot(position.x - collider.x, position.z - collider.z) < 0.001);
    assert.ok(Math.abs(Math.hypot(matrix.elements[0], matrix.elements[2]) * 0.075 - collider.radius) < 0.001);
    assert.ok(inForest(course, position.x, position.z));
    assert.equal(inLake(course, position.x, position.z), false);
    assert.equal(onTrack(course, position.x, position.z, 3), false);
    assert.ok(Math.hypot(position.x - course.start.x, position.z - course.start.z) >= 20);
    heights.add(matrix.elements[5].toFixed(2));
  }
  assert.ok(heights.size > 1);
  for (const tree of [forest, again]) {
    tree.traverse(object => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        if (object.material.map) object.material.map.dispose();
        object.material.dispose();
      }
    });
  }
});

test('tree trunks block swept movement and allow players to move around them', () => {
  const trunks = [{ x: 0, z: 0, radius: 1 }];
  const straight = moveAroundTrunks({ x: -5, z: 0 }, { x: 5, z: 0 }, trunks);
  assert.ok(straight.at(-1).x < -1.35 && straight.at(-1).x > -1.36);
  const clear = moveAroundTrunks({ x: -5, z: 2 }, { x: 5, z: 2 }, trunks);
  assert.deepEqual(clear.at(-1), { x: 5, z: 2 });
  const diagonal = moveAroundTrunks({ x: -5, z: 0 }, { x: 5, z: 1 }, trunks);
  assert.ok(diagonal.at(-1).z > 1);
  let previous = { x: -5, z: 0 };
  for (const point of diagonal) {
    const dx = point.x - previous.x;
    const dz = point.z - previous.z;
    const length = dx * dx + dz * dz;
    const t = length ? Math.max(0, Math.min(1, -(previous.x * dx + previous.z * dz) / length)) : 0;
    assert.ok(Math.hypot(previous.x + dx * t, previous.z + dz * t) >= 1.35 - 1e-8);
    previous = point;
  }
  const escape = moveAroundTrunks({ x: 0.5, z: 0 }, { x: 2, z: 0 }, trunks);
  assert.deepEqual(escape.at(-1), { x: 2, z: 0 });
});

test('speed multiplier scales both walking and running', () => {
  for (const running of [false, true]) {
    const options = { running, stamina: 100, forest: true, slope: 0.1 };
    assert.equal(movementSpeed({ ...options, multiplier: 4 }), movementSpeed(options) * 4);
  }
});

test('map, compass and watch speed reductions add together for all terrain and movement modes', () => {
  for (const running of [false, true]) {
    for (const terrain of [{ forest: false }, { forest: true }, { forest: false, track: true }, { forest: false, water: true }]) {
      const options = { ...terrain, running, stamina: 100, slope: 0.1, multiplier: 2 };
      const speed = movementSpeed(options);
      for (const [map, compass, time, factor] of [
        [false, false, false, 1], [true, false, false, 0.75],
        [false, true, false, 0.9], [false, false, true, 0.9],
        [true, true, false, 0.65], [true, false, true, 0.65],
        [false, true, true, 0.8], [true, true, true, 0.55]
      ]) {
        assert.ok(Math.abs(movementSpeed({ ...options, map, compass, time }) - speed * factor) < 1e-10);
      }
    }
  }
});

test('assisted map doubles the map penalty and combines with other aids', () => {
  for (const running of [false, true]) {
    for (const terrain of [{ forest: false }, { forest: true }, { forest: false, track: true }, { forest: false, water: true }]) {
      const options = { ...terrain, running, stamina: 100, slope: 0.1, multiplier: 2 };
      const speed = movementSpeed(options);
      assert.ok(Math.abs(movementSpeed({ ...options, map: true, assistedMap: true }) - speed * 0.5) < 1e-10);
      assert.ok(Math.abs(movementSpeed({ ...options, map: true, assistedMap: true, compass: true, time: true }) - speed * 0.3) < 1e-10);
      assert.equal(movementSpeed({ ...options, assistedMap: true }), speed);
    }
  }
});

test('track membership follows the full path and its width, including bends and ends', () => {
  const course = { tracks: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }]] };
  assert.equal(onTrack(course, 5, TRACK_HALF_WIDTH), true);
  assert.equal(onTrack(course, 5, TRACK_HALF_WIDTH + 0.01), false);
  assert.equal(onTrack(course, 10 + TRACK_HALF_WIDTH, 5), true);
  assert.equal(onTrack(course, -TRACK_HALF_WIDTH, 0), true);
  assert.equal(onTrack(course, -TRACK_HALF_WIDTH - 0.01, 0), false);
});

test('tracks boost walking and running while preserving slope, exhaustion and speed settings', () => {
  for (const running of [false, true]) {
    for (const stamina of [0, 100]) {
      const options = { running, stamina, forest: false, slope: 0.1, multiplier: 2 };
      const trackSpeed = movementSpeed({ ...options, track: true });
      assert.ok(Math.abs(trackSpeed / movementSpeed(options) - 1.35) < 1e-10);
      assert.equal(movementSpeed({ ...options, forest: true, track: true }), trackSpeed);
      assert.ok(trackSpeed < movementSpeed({ ...options, slope: 0, track: true }));
    }
  }
});

test('lake membership and bed match the irregular rotated shoreline', () => {
  const lake = { x: 0, z: 0, radiusX: 10, radiusZ: 5, cos: 0, sin: 1, level: 0, phase1: 0.2, phase2: 1, lobes1: 3, lobes2: 5 };
  const course = { peaks: [], cliffs: [], lakes: [lake] };
  assert.equal(elevation(course, 0, 0), -0.5);
  const radii = [];
  for (let i = 0; i < 64; i++) {
    const angle = i * Math.PI * 2 / 64;
    const inside = lakeShorePoint(lake, angle, 0.999);
    const outside = lakeShorePoint(lake, angle, 1.001);
    const shore = lakeShorePoint(lake, angle);
    assert.equal(inLake(course, inside.x, inside.z), true);
    assert.equal(inLake(course, outside.x, outside.z), false);
    assert.ok(Math.abs(elevation(course, shore.x, shore.z) - lake.level) < 1e-10);
    radii.push(Math.hypot(shore.z / lake.radiusX, shore.x / lake.radiusZ));
  }
  assert.ok(Math.max(...radii) - Math.min(...radii) > 0.25);
});

test('swimming starts more than five metres from the nearest shoreline', () => {
  const lake = { x: 0, z: 0, radiusX: 20, radiusZ: 20, cos: 1, sin: 0, level: 0, phase1: 0, phase2: 0, lobes1: 0, lobes2: 0 };
  const course = { lakes: [lake] };
  assert.equal(waterState(course, 21, 0), 'land');
  assert.equal(waterState(course, 15.001, 0), 'wading');
  assert.equal(waterState(course, 15, 0), 'wading');
  assert.equal(waterState(course, 14.999, 0), 'swimming');
  assert.equal(waterState(course, 0, 0), 'swimming');
  const angle = 0.1234567;
  assert.equal(waterState(course, 15 * Math.cos(angle), 15 * Math.sin(angle)), 'wading');
  assert.equal(waterState(course, 14.999 * Math.cos(angle), 14.999 * Math.sin(angle)), 'swimming');
  const elongated = { ...lake, radiusX: 100, radiusZ: 10 };
  assert.equal(waterState({ lakes: [elongated] }, 90, 0), 'wading');
  assert.equal(waterState({ lakes: [elongated] }, 80, 0), 'swimming');
  const boundary = [{ x: -20, z: -10 }, { x: 20, z: -10 }, { x: 20, z: 10 }, { x: -20, z: 10 }];
  const edited = { lakes: [{ boundary, bounds: { minX: -20, maxX: 20, minZ: -10, maxZ: 10 } }] };
  assert.equal(waterState(edited, 0, 5), 'wading');
  assert.equal(waterState(edited, 0, 4.999), 'swimming');
  assert.equal(waterState(edited, 21, 0), 'land');
  assert.equal(waterState({ lakes: [] }, 0, 0), 'land');
});

test('added, reshaped and removed lakes update shoreline, water and terrain', () => {
  const course = createCourse({ ...settings, hills: 0 });
  const center = { x: 0, z: 0 };
  const circle = Array.from({ length: FOREST_BOUNDARY_POINTS }, (_, i) => ({
    x: center.x + 30 * Math.cos(i * Math.PI * 2 / FOREST_BOUNDARY_POINTS),
    z: center.z + 30 * Math.sin(i * Math.PI * 2 / FOREST_BOUNDARY_POINTS)
  }));
  const layout = [{ source: null, center, boundary: circle }];
  assert.equal(lakeLayoutError(course, layout), null);
  applyLakeLayout(course, layout);
  assert.equal(inLake(course, 0, 0), true);
  assert.equal(inLake(course, 40, 0), false);
  assert.equal(elevation(course, 0, 0), course.lakes[0].level - 0.5);
  const edited = copyLakeLayout(layout);
  edited[0].boundary[0].x += 10;
  assert.equal(lakeLayoutError(course, edited), null);
  applyLakeLayout(course, edited);
  assert.equal(inLake(course, 35, 0), true);
  assert.equal(lakeBoundary(course.lakes[0])[0].x, 40);
  assert.match(lakeLayoutError(course, [edited[0], edited[0]]), /overlap/i);
  assert.match(lakeLayoutError(course, [{ ...edited[0], center: { x: 500, z: 500 } }]), /centre/i);
  const steep = { ...course, peaks: [{ x: 0, z: 0, radius: 20, height: 100 }] };
  assert.match(lakeLayoutError(steep, edited), /flat/i);
  const cliff = { ...course, cliffs: [{ start: { x: 45, z: -30 }, end: { x: 45, z: 30 } }] };
  assert.match(lakeLayoutError(cliff, edited), /cliff/i);
  applyLakeLayout(course, []);
  assert.equal(inLake(course, 0, 0), false);
  assert.equal(elevation(course, 0, 0), 0);
});

test('the same lake candidate has approximately three times its previous surface area', () => {
  const lake = createCourse({ ...settings, seed: 1, hills: 0 }).lakes[0];
  let twiceArea = 0;
  for (let i = 0; i < 1024; i++) {
    const a = lakeShorePoint(lake, i * Math.PI * 2 / 1024);
    const b = lakeShorePoint(lake, (i + 1) * Math.PI * 2 / 1024);
    twiceArea += (a.x - lake.x) * (b.z - lake.z) - (b.x - lake.x) * (a.z - lake.z);
  }
  // This candidate's surface area before the enlargement was six times the original ellipse.
  assert.ok(Math.abs(Math.abs(twiceArea) / 2 / (6 * 2641.667072961523) - 3) < 0.001);
});

test('smaller lakes are used when larger lakes cannot fit', () => {
  const course = createCourse({ ...settings, seed: 0 });
  const minimumLargeRadius = course.size * 0.018 * Math.sqrt(18 / (1 + (0.2 ** 2 + 0.13 ** 2) / 2));
  assert.equal(course.lakes.length, 2);
  assert.ok(course.lakes.every(lake => lake.radiusX < minimumLargeRadius));
});

test('a control is placed on land by a lake when a suitable shore exists', () => {
  let coursesWithLakes = 0;
  for (const size of [800, 1200, 1600]) {
    for (const hills of [0.5, 1, 1.7]) {
      for (const seed of [0, 1, 2]) {
        const course = createCourse({ ...settings, seed, size, hills, controls: 15 });
        if (!course.lakes.length) continue;
        coursesWithLakes++;
        const lakeside = course.controls.filter(control => course.lakes.some(lake => {
          const dx = control.x - lake.x;
          const dz = control.z - lake.z;
          const angle = Math.atan2((-dx * lake.sin + dz * lake.cos) / lake.radiusZ, (dx * lake.cos + dz * lake.sin) / lake.radiusX);
          const shore = lakeShorePoint(lake, angle);
          return Math.abs(Math.hypot(control.x - shore.x, control.z - shore.z) - 1) < 1e-6;
        }));
        assert.equal(lakeside.length, 1);
        const control = lakeside[0];
        assert.equal(inLake(course, control.x, control.z), false);
        assert.equal(crossesCliff(course, control, control, 25), false);
        assert.ok(Math.abs(control.x) < size * 0.42 && Math.abs(control.z) < size * 0.42);
        assert.ok([course.start, ...course.controls.filter(other => other !== control)]
          .every(other => Math.hypot(control.x - other.x, control.z - other.z) > size * 0.1));
        const result = punchControl(course, control.x, control.z);
        assert.equal(result.number, control.number);
      }
    }
  }
  assert.ok(coursesWithLakes > 0);
});

test('courses without lakes or controls remain valid', () => {
  const withoutLakes = createCourse({ ...settings, seed: 2 });
  assert.equal(withoutLakes.lakes.length, 0);
  assert.equal(withoutLakes.controls.length, settings.controls);
  const withoutControls = createCourse({ ...settings, seed: 1, hills: 0, controls: 0 });
  assert.ok(withoutControls.lakes.length > 0);
  assert.equal(withoutControls.controls.length, 0);
});

test('lake water slows walking and running and overrides other terrain bonuses', () => {
  for (const running of [false, true]) {
    for (const stamina of [0, 100]) {
      const options = { running, stamina, forest: false, slope: 0.1, multiplier: 2 };
      const waterSpeed = movementSpeed({ ...options, water: true });
      assert.equal(waterSpeed, movementSpeed(options) * 0.5);
      assert.equal(movementSpeed({ ...options, forest: true, track: true, water: true }), waterSpeed);
      assert.equal(movementSpeed({ ...options, water: true, swimming: true }), waterSpeed * 0.75);
      assert.equal(movementSpeed({ ...options, forest: true, track: true, swimming: true }), waterSpeed * 0.75);
      assert.equal(movementSpeed({ ...options, water: true, swimming: true, map: true }), waterSpeed * 0.75 * 0.75);
    }
  }
});

test('generated lakes use flat ground, leave landmarks and tracks clear, and have a level surface', () => {
  let tested = 0;
  for (const size of [800, 1200, 1600]) {
    for (const hills of [0.5, 1, 1.7]) {
      for (let seed = 0; seed < 10; seed++) {
        const course = createCourse({ ...settings, seed, size, hills, controls: 15 });
        const natural = { ...course, lakes: [] };
        assert.ok(course.lakes.length <= 2);
        for (const lake of course.lakes) {
          tested++;
          assert.ok(inLake(course, lake.x, lake.z));
          assert.ok(elevation(course, lake.x, lake.z) < lake.level);
          for (const point of [course.start, ...course.controls]) {
            assert.equal(inLake(course, point.x, point.z), false);
          }
          for (const radius of [0, 0.65, 1, 1.3]) {
            for (let i = 0; i < 24; i++) {
              const angle = i * Math.PI * 2 / 24;
              const { x, z } = lakeShorePoint(lake, angle, radius);
              const gx = elevation(natural, x + 0.5, z) - elevation(natural, x - 0.5, z);
              const gz = elevation(natural, x, z + 0.5) - elevation(natural, x, z - 0.5);
              assert.ok(Math.hypot(gx, gz) <= 0.06001);
              assert.equal(onTrack(course, x, z), false);
              assert.equal(crossesCliff(course, { x, z }, { x, z }), false);
              if (radius <= 1) assert.ok(elevation(course, x, z) <= lake.level + 1e-10);
            }
          }
        }
      }
    }
  }
  assert.ok(tested > 0);
});

test('cliffs block crossings and approaches but can be passed around their ends', () => {
  const course = { cliffs: [{ start: { x: -20, z: 0 }, end: { x: 20, z: 0 } }] };
  assert.equal(crossesCliff(course, { x: 0, z: -30 }, { x: 0, z: 30 }), true);
  assert.equal(crossesCliff(course, { x: 0, z: -4 }, { x: 0, z: -1 }), true);
  assert.equal(crossesCliff(course, { x: 0, z: -4 }, { x: 0, z: -2 }), false);
  assert.equal(crossesCliff(course, { x: 17, z: -5 }, { x: 23, z: 5 }), true);
  assert.equal(crossesCliff(course, { x: 22, z: -5 }, { x: 22, z: 5 }), false);
});

test('cliff top and bottom blend into the terrain and taper at both ends', () => {
  const cliff = { start: { x: -40, z: 0 }, end: { x: 40, z: 0 }, height: 10 };
  const course = { peaks: [], cliffs: [cliff], lakes: [] };
  const top = cliffElevation(course, cliff, 0.5, 1);
  const bottom = cliffElevation(course, cliff, 0.5, -1);
  assert.equal(top - bottom, cliff.height);
  assert.ok(Math.abs(elevation(course, 0, -0.001) - top) < 0.001);
  assert.ok(Math.abs(elevation(course, 0, 0.001) - bottom) < 0.001);
  assert.equal(elevation(course, 0, -CLIFF_BLEND_WIDTH), 0);
  assert.equal(elevation(course, 0, CLIFF_BLEND_WIDTH), 0);
  assert.equal(cliffElevation(course, cliff, 0, 1), cliffElevation(course, cliff, 0, -1));
  assert.equal(cliffElevation(course, cliff, 1, 1), cliffElevation(course, cliff, 1, -1));
});

test('generated cliffs leave start and controls clear and do not join other cliffs', () => {
  for (const size of [800, 1200, 1600]) {
    for (let seed = 0; seed < 100; seed++) {
      const course = createCourse({ ...settings, seed, size, controls: 15 });
      assert.ok(course.cliffs.length <= 5);
      assert.equal(course.tracks.length, 5);
      assert.deepEqual(course.tracks[0][0], course.start);
      for (const track of course.tracks) {
        assert.ok(track.length >= 5);
        for (let i = 1; i < track.length; i++) {
          assert.ok(Math.abs(track[i].x) < size / 2 - 8 && Math.abs(track[i].z) < size / 2 - 8);
          assert.equal(crossesCliff(course, track[i - 1], track[i], TRACK_HALF_WIDTH + 1.5), false);
        }
      }
      for (const point of [course.start, ...course.controls]) {
        assert.equal(crossesCliff(course, point, point), false);
      }
      for (const [index, cliff] of course.cliffs.entries()) {
        assert.ok(Math.max(Math.abs(cliff.start.x), Math.abs(cliff.start.z), Math.abs(cliff.end.x), Math.abs(cliff.end.z)) < size / 2 - 20);
        assert.equal(crossesCliff({ cliffs: course.cliffs.slice(0, index) }, cliff.start, cliff.end), false);
      }
    }
  }
});

test('cliffs follow steep slopes along their entire length rather than flat ground', () => {
  const flat = createCourse({ ...settings, hills: 0 });
  assert.equal(flat.cliffs.length, 0);
  assert.equal(createCourse({ ...settings, size: 800, hills: 1.7 }).cliffs.length, 5);
  let tested = 0;
  for (const size of [800, 1200, 1600]) {
    for (const hills of [0.5, 1, 1.7]) {
      for (let seed = 0; seed < 15; seed++) {
        const course = createCourse({ ...settings, seed, size, hills, controls: 15 });
        const natural = { ...course, cliffs: [], lakes: [] };
        for (const cliff of course.cliffs) {
          tested++;
          const dx = cliff.end.x - cliff.start.x;
          const dz = cliff.end.z - cliff.start.z;
          const length = Math.hypot(dx, dz);
          const nx = -dz / length;
          const nz = dx / length;
          const samples = Math.ceil(length);
          for (let i = 0; i <= samples; i++) {
            const x = cliff.start.x + dx * i / samples;
            const z = cliff.start.z + dz * i / samples;
            const downhill = elevation(natural, x - nx * 0.5, z - nz * 0.5) - elevation(natural, x + nx * 0.5, z + nz * 0.5);
            assert.ok(downhill >= 0.2, `cliff crosses insufficient slope: ${downhill}`);
          }
        }
      }
    }
  }
  assert.ok(tested > 0);
});

test('control numbers are unique, within 20–110, and score in tens', () => {
  const seen = new Set();
  for (let seed = 0; seed < 100; seed++) {
    const course = createCourse({ ...settings, seed, controls: 15 });
    const numbers = course.controls.map(control => control.number);
    assert.equal(new Set(numbers).size, numbers.length);
    for (const number of numbers) {
      assert.ok(Number.isInteger(number) && number >= 20 && number <= 110);
      seen.add(number);
    }
  }
  assert.ok(seen.has(20) && seen.has(110));
  assert.equal(controlPoints(20), 20);
  assert.equal(controlPoints(82), 80);
  assert.equal(controlPoints(89), 80);
  assert.equal(controlPoints(110), 110);
  assert.throws(() => createCourse({ ...settings, controls: 92 }), RangeError);
});

test('controls can be punched in any order, only nearby, and only once', () => {
  const course = createCourse(settings);
  const control = course.controls[5];
  assert.equal(punchControl(course, control.x + 12, control.z), null);
  assert.deepEqual(punchControl(course, control.x, control.z), { index: 5, number: control.number, points: controlPoints(control.number) });
  assert.equal(punchControl(course, control.x, control.z), null);
  assert.deepEqual(punchControl(course, course.controls[0].x, course.controls[0].z), { index: 0, number: course.controls[0].number, points: controlPoints(course.controls[0].number) });
});

test('recorded track preserves each moved position without duplicate stationary points', () => {
  const track = [];
  const position = { x: 10, z: 20 };
  recordTrackPoint(track, position);
  recordTrackPoint(track, position);
  position.x = 11;
  recordTrackPoint(track, position);
  position.z = 21;
  recordTrackPoint(track, position);
  assert.deepEqual(track, [{ x: 10, z: 20 }, { x: 11, z: 20 }, { x: 11, z: 21 }]);
});

test('late penalties round up each minute without making the score negative', () => {
  assert.deepEqual(scoreResult(50, 0), { points: 50, penalty: 0, total: 50 });
  assert.deepEqual(scoreResult(50, -61), { points: 50, penalty: 20, total: 30 });
  assert.equal(scoreResult(10, -120).total, 0);
  assert.equal(formatTime(-61), '+01:01');
  assert.equal(formatTime(3600), '1:00:00');
});
