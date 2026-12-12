import { DEFAULT_SPEED_SETTINGS } from './speed-settings.js';

export function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export const GROVE_EXTENT = 1.33;
export const TRACK_HALF_WIDTH = 2.5;
export const MAX_TRACKS = 32;
export const MAX_TRACK_POINTS = 256;
export const CLIFF_BLEND_WIDTH = 20;
export const FOREST_BOUNDARY_POINTS = 64;
export const MAX_LAKES = 8;
export const MAX_CONTOUR_EDITS = 64;
export const DEFAULT_POSITION_MAP_PENALTY = 2;
export function validPositionMapPenalty(minutes) {
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440;
}
export class ContourEditError extends Error {}
const MIN_CLIFF_SLOPE = 0.2;
const LAKE_SCALE = Math.sqrt(6 / (1 + (0.2 ** 2 + 0.13 ** 2) / 2));
const COURSE_OPTIONS = {
  size: [800, 1200, 1600],
  hills: [0.5, 1, 1.7],
  forest: [0.5, 1, 1.6],
  controls: [6, 10, 15],
  duration: [5, 15, 30, 60]
};

export function validCourseSettings(settings) {
  return !!settings && Number.isInteger(settings.seed) && settings.seed >= 0 && settings.seed <= 0xffffffff &&
    Object.entries(COURSE_OPTIONS).every(([key, choices]) => choices.includes(settings[key]));
}

export function createCourse({ seed, size, hills, forest, controls, duration }) {
  if (!Number.isInteger(controls) || controls < 0 || controls > 91) {
    throw new RangeError('The number of controls must be an integer between 0 and 91.');
  }
  const random = randomGenerator(seed);
  const shapeRandom = randomGenerator(seed ^ 0x7f4a7c15);
  const peaks = Array.from({ length: 10 }, () => ({
    x: (random() - 0.5) * size,
    z: (random() - 0.5) * size,
    radius: size * (0.09 + random() * 0.16),
    height: (18 + random() * 40) * hills
  }));
  const groves = Array.from({ length: Math.round(9 * forest) }, () => {
    const rotation = shapeRandom() * Math.PI * 2;
    return {
      x: (random() - 0.5) * size * 0.9,
      z: (random() - 0.5) * size * 0.9,
      radius: size * (0.065 + random() * 0.065),
      scaleX: 0.75 + shapeRandom() * 0.5,
      scaleZ: 0.7 + shapeRandom() * 0.6,
      cos: Math.cos(rotation),
      sin: Math.sin(rotation),
      phase1: shapeRandom() * Math.PI * 2,
      phase2: shapeRandom() * Math.PI * 2,
      lobes1: 3 + Math.floor(shapeRandom() * 2),
      lobes2: 5 + Math.floor(shapeRandom() * 3)
    };
  });
  const start = { x: 0, z: size * 0.36 };
  const points = [];
  let attempts = 0;
  while (points.length < controls && attempts++ < 10000) {
    const point = {
      x: (random() - 0.5) * size * 0.84,
      z: (random() - 0.5) * size * 0.84,
      found: false
    };
    if ([start, ...points].every(other => Math.hypot(point.x - other.x, point.z - other.z) > size * 0.1)) points.push(point);
  }
  if (points.length !== controls) throw new Error('Unable to generate a course with the requested controls.');
  const numbers = Array.from({ length: 91 }, (_, index) => index + 20);
  for (const point of points) {
    const index = Math.floor(random() * numbers.length);
    point.number = numbers[index];
    numbers.splice(index, 1);
  }
  const cliffs = [];
  const course = { seed, size, hills, forest, duration, generatedControls: controls, positionMapPenalty: DEFAULT_POSITION_MAP_PENALTY, speedSettings: { ...DEFAULT_SPEED_SETTINGS }, contourEdits: [], peaks, groves, forestEdits: groves.map(() => null), start, controls: points, cliffs, tracks: [], lakes: [] };
  let cliffAttempts = 0;
  while (cliffs.length < 5 && cliffAttempts++ < 1800) {
    const x = (random() - 0.5) * size * 0.7;
    const z = (random() - 0.5) * size * 0.7;
    const gradient = elevationGradient(course, x, z);
    const slope = Math.hypot(gradient.x, gradient.z);
    if (slope < MIN_CLIFF_SLOPE) continue;
    const length = size * (0.03 + random() * 0.1);
    const dx = -gradient.z / slope * length / 2;
    const dz = gradient.x / slope * length / 2;
    const cliff = { start: { x: x - dx, z: z - dz }, end: { x: x + dx, z: z + dz }, height: 10 + random() * 8 };
    if ([start, ...points].some(point => pointSegmentDistance(point, cliff.start, cliff.end) < 25)) continue;
    if (cliffs.some(other => segmentDistance(cliff.start, cliff.end, other.start, other.end) < 30)) continue;
    const samples = Math.ceil(length / 4);
    let steep = true;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const local = elevationGradient(course, cliff.start.x + 2 * dx * t, cliff.start.z + 2 * dz * t);
      // Leave a margin for the terrain between sampled points.
      if ((local.x * gradient.x + local.z * gradient.z) / slope < MIN_CLIFF_SLOPE + 0.005) {
        steep = false;
        break;
      }
    }
    if (!steep) continue;
    cliffs.push(cliff);
  }
  const trackRandom = randomGenerator(seed ^ 0x5b7d2c19);
  for (let i = 0; i < 5; i++) {
    let track;
    for (let attempt = 0; attempt < 100; attempt++) {
      const origin = i === 0 ? { ...start } : {
        x: (trackRandom() - 0.5) * size * 0.76,
        z: (trackRandom() - 0.5) * size * 0.76
      };
      if (crossesCliff(course, origin, origin, TRACK_HALF_WIDTH + 1.5)) continue;
      const candidate = [origin];
      let direction = trackRandom() * Math.PI * 2;
      for (let step = 0; step < 12; step++) {
        const from = candidate[candidate.length - 1];
        let next;
        for (let turn = 0; turn < 12; turn++) {
          const angle = direction + (trackRandom() - 0.5) * (turn < 4 ? 0.9 : Math.PI);
          const distance = size * (0.02 + trackRandom() * 0.01);
          const point = { x: from.x + Math.cos(angle) * distance, z: from.z + Math.sin(angle) * distance };
          if (Math.abs(point.x) >= size / 2 - 8 || Math.abs(point.z) >= size / 2 - 8) continue;
          if (crossesCliff(course, from, point, TRACK_HALF_WIDTH + 1.5)) continue;
          direction = angle;
          next = point;
          break;
        }
        if (!next) break;
        candidate.push(next);
      }
      if (candidate.length >= 5) {
        track = candidate;
        break;
      }
    }
    if (!track) throw new Error('Unable to generate a passable track.');
    course.tracks.push(track);
  }

  for (const areaFactor of [3, 2, 1]) {
    const lakeRandom = randomGenerator(seed ^ 0x3e57a419);
    const lakeShapeRandom = randomGenerator(seed ^ 0x6a34d9e7);
    const radiusScale = LAKE_SCALE * Math.sqrt(areaFactor);
    for (let attempt = 0; course.lakes.length < 2 && attempt < 4000; attempt++) {
      const radiusX = size * (0.018 + lakeRandom() * 0.018) * radiusScale;
      const radiusZ = radiusX * (0.7 + lakeRandom() * 0.3);
      const rotation = lakeRandom() * Math.PI * 2;
      const lake = {
        x: (lakeRandom() - 0.5) * size * 0.8,
        z: (lakeRandom() - 0.5) * size * 0.8,
        radiusX, radiusZ, cos: Math.cos(rotation), sin: Math.sin(rotation),
        phase1: lakeShapeRandom() * Math.PI * 2,
        phase2: lakeShapeRandom() * Math.PI * 2,
        lobes1: 3 + Math.floor(lakeShapeRandom() * 2),
        lobes2: 5 + Math.floor(lakeShapeRandom() * 3)
      };
      const extent = radiusX * GROVE_EXTENT * 1.3;
      if (Math.abs(lake.x) + extent > size / 2 - 8 || Math.abs(lake.z) + extent > size / 2 - 8) continue;
      if ([start, ...points].some(point => Math.hypot(point.x - lake.x, point.z - lake.z) < extent + 15)) continue;
      if (cliffs.some(cliff => pointSegmentDistance(lake, cliff.start, cliff.end) < extent + CLIFF_BLEND_WIDTH + 5)) continue;
      if (course.lakes.some(other => Math.hypot(other.x - lake.x, other.z - lake.z) < extent + other.radiusX * GROVE_EXTENT * 1.3 + 10)) continue;
      if (course.tracks.some(track => track.slice(1).some((point, index) =>
        pointSegmentDistance(lake, track[index], point) < extent + TRACK_HALF_WIDTH + 3))) continue;
      const centerHeight = elevation(course, lake.x, lake.z);
      let flat = true;
      for (let ring = 0; ring <= 2 && flat; ring++) {
        const count = ring === 0 ? 1 : 24;
        const distance = ring * 0.65;
        for (let i = 0; i < count; i++) {
          const angle = i * Math.PI * 2 / count;
          const { x, z } = lakeShorePoint(lake, angle, distance);
          const gradient = elevationGradient(course, x, z);
          if (Math.hypot(gradient.x, gradient.z) > 0.06 || Math.abs(elevation(course, x, z) - centerHeight) > 2.5) {
            flat = false;
            break;
          }
        }
      }
      if (!flat) continue;
      lake.level = centerHeight;
      course.lakes.push(lake);
    }
    if (course.lakes.length === 2) break;
  }
  placeLakesideControl(course);
  course.generatedLakes = course.lakes.map(lake => ({ ...lake }));
  course.lakeLayout = course.generatedLakes.map((_, source) => ({ source, boundary: null }));
  return course;
}

function placeLakesideControl(course) {
  const { controls, lakes, cliffs, size, start } = course;
  if (!controls.length || !lakes.length) return;
  let best;
  const spacing = size * 0.1;
  for (const lake of lakes) {
    for (let i = 0; i < 256; i++) {
      const shore = lakeShorePoint(lake, i * Math.PI * 2 / 256);
      const dx = shore.x - lake.x;
      const dz = shore.z - lake.z;
      const length = Math.hypot(dx, dz);
      const candidate = { x: shore.x + dx / length, z: shore.z + dz / length };
      if (Math.abs(candidate.x) >= size * 0.42 || Math.abs(candidate.z) >= size * 0.42 ||
          Math.hypot(candidate.x - start.x, candidate.z - start.z) <= spacing ||
          inLake(course, candidate.x, candidate.z) ||
          cliffs.some(cliff => pointSegmentDistance(candidate, cliff.start, cliff.end) < 25)) continue;
      const nearby = controls.filter(control => Math.hypot(candidate.x - control.x, candidate.z - control.z) <= spacing);
      if (nearby.length > 1) continue;
      for (const control of nearby.length ? nearby : controls) {
        const distance = Math.hypot(candidate.x - control.x, candidate.z - control.z);
        if (!best || distance < best.distance) best = { control, candidate, distance };
      }
    }
  }
  if (best) {
    best.control.x = best.candidate.x;
    best.control.z = best.candidate.z;
  }
}

function pointSegmentDistance(point, start, end) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.z - (start.z + t * dz));
}

function segmentDistance(a, b, c, d) {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const cdx = d.x - c.x;
  const cdz = d.z - c.z;
  const cross = abx * cdz - abz * cdx;
  if (cross !== 0) {
    const t = ((c.x - a.x) * cdz - (c.z - a.z) * cdx) / cross;
    const u = ((c.x - a.x) * abz - (c.z - a.z) * abx) / cross;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0;
  }
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

export function crossesCliff(course, start, end, clearance = 1.5) {
  return course.cliffs.some(cliff => segmentDistance(start, end, cliff.start, cliff.end) <= clearance);
}

export function controlLayoutError(course, start, controls) {
  if (!Array.isArray(controls) || controls.length > 91) return 'Use at most 91 controls.';
  const limit = course.size / 2 - 12;
  const inside = point => point && Number.isFinite(point.x) && Number.isFinite(point.z) &&
    Math.abs(point.x) <= limit && Math.abs(point.z) <= limit;
  if (!inside(start)) return 'The start/finish must be at least 12 metres inside the map.';
  if (crossesCliff(course, start, start, 15)) return 'The start/finish must be at least 15 metres from a cliff.';
  const numbers = new Set();
  for (let i = 0; i < controls.length; i++) {
    const control = controls[i];
    if (!inside(control)) return 'Controls must be at least 12 metres inside the map.';
    if (!Number.isInteger(control.number) || control.number < 20 || control.number > 110 || numbers.has(control.number)) {
      return 'Control numbers must be unique whole numbers from 20 to 110.';
    }
    numbers.add(control.number);
    if (crossesCliff(course, control, control, 5)) return 'Controls must be at least 5 metres from a cliff.';
    if ([start, ...controls.slice(0, i)].some(point => Math.hypot(point.x - control.x, point.z - control.z) < 24)) {
      return 'Controls and the start/finish must be at least 24 metres apart.';
    }
  }
  return null;
}

export function controlPoints(number) {
  return Math.floor(number / 10) * 10;
}

function terrainElevation(course, x, z, seamCliff, seamSide) {
  let height = course.peaks.reduce((height, peak) => {
    const distance = ((x - peak.x) ** 2 + (z - peak.z) ** 2) / (peak.radius ** 2);
    return height + peak.height * Math.exp(-distance);
  }, 0);
  for (const cliff of course.cliffs) {
    const dx = cliff.end.x - cliff.start.x;
    const dz = cliff.end.z - cliff.start.z;
    const length = Math.hypot(dx, dz);
    const along = ((x - cliff.start.x) * dx + (z - cliff.start.z) * dz) / length;
    if (along <= 0 || along >= length) continue;
    const across = (-(x - cliff.start.x) * dz + (z - cliff.start.z) * dx) / length;
    if (Math.abs(across) >= CLIFF_BLEND_WIDTH) continue;
    const edgeDistance = Math.min(along, length - along);
    const end = Math.min(1, edgeDistance / Math.min(CLIFF_BLEND_WIDTH, length / 2));
    const width = 1 - Math.abs(across) / CLIFF_BLEND_WIDTH;
    const endBlend = end * end * (3 - 2 * end);
    const widthBlend = width * width * (3 - 2 * width);
    const side = cliff === seamCliff ? seamSide : across < 0 ? 1 : -1;
    height += side * cliff.height / 2 * endBlend * widthBlend;
  }
  for (const edit of course.contourEdits || []) {
    const distance = Math.hypot(x - edit.target.x, z - edit.target.z);
    if (distance >= edit.radius || height <= edit.level - 10 || height >= edit.level + 10) continue;
    const lower = edit.level - 10, upper = edit.level + 10;
    const remapped = height <= edit.targetHeight
      ? lower + (height - lower) * (edit.level - lower) / (edit.targetHeight - lower)
      : edit.level + (height - edit.targetHeight) * (upper - edit.level) / (upper - edit.targetHeight);
    const t = 1 - distance / edit.radius;
    const weight = t * t * (3 - 2 * t);
    height += (remapped - height) * weight;
  }
  for (const lake of course.lakes) {
    if (lake.boundary) {
      const { minX, maxX, minZ, maxZ } = lake.bounds;
      if (x < minX - 12 || x > maxX + 12 || z < minZ - 12 || z > maxZ + 12) continue;
      const inside = insideForestBoundary(lake.boundary, x, z);
      let distance = Infinity;
      for (let i = 0; i < lake.boundary.length; i++) {
        distance = Math.min(distance, pointSegmentDistance({ x, z }, lake.boundary[i], lake.boundary[(i + 1) % lake.boundary.length]));
      }
      if (inside) {
        const depth = Math.min(1, distance / 10);
        return lake.level - 0.5 * depth * depth * (3 - 2 * depth);
      }
      if (distance < 12) {
        const t = distance / 12;
        const blend = t * t * (3 - 2 * t);
        height = lake.level * (1 - blend) + height * blend;
      }
      continue;
    }
    const distance = lakeDistance(lake, x, z);
    if (distance < 1) {
      const edge = distance * distance * (3 - 2 * distance);
      return lake.level - 0.5 * (1 - edge);
    }
    if (distance < 1.3) {
      const t = (distance - 1) / 0.3;
      const blend = t * t * (3 - 2 * t);
      height = lake.level * (1 - blend) + height * blend;
    }
  }
  return height;
}

export function elevation(course, x, z) {
  return terrainElevation(course, x, z);
}

export function cliffElevation(course, cliff, t, side) {
  const x = cliff.start.x + (cliff.end.x - cliff.start.x) * t;
  const z = cliff.start.z + (cliff.end.z - cliff.start.z) * t;
  return terrainElevation(course, x, z, cliff, side);
}

export function copyContourEdits(edits) {
  return edits.map(({ level, source, target }) => ({ level, source: { ...source }, target: { ...target } }));
}

function contourBrushTouchesBoundary(target, radius, boundary) {
  return insideForestBoundary(boundary, target.x, target.z) || boundary.some((point, index) =>
    pointSegmentDistance(target, point, boundary[(index + 1) % boundary.length]) <= radius + 15);
}

export function prepareContourEdits(course, edits) {
  if (!Array.isArray(edits) || edits.length > MAX_CONTOUR_EDITS) {
    throw new ContourEditError(`Use at most ${MAX_CONTOUR_EDITS} contour edits.`);
  }
  const working = { ...course, contourEdits: [] };
  for (const edit of edits) {
    const { level, source, target } = edit || {};
    const inside = point => point && Number.isFinite(point.x) && Number.isFinite(point.z) &&
      Math.abs(point.x) <= course.size / 2 && Math.abs(point.z) <= course.size / 2;
    if (!Number.isInteger(level) || level < 10 || level % 10 || !inside(source) || !inside(target)) {
      throw new ContourEditError('Invalid contour or map position.');
    }
    const distance = Math.hypot(target.x - source.x, target.z - source.z);
    if (distance < 1 || distance > 30) throw new ContourEditError('Move a contour between 1 and 30 metres at a time.');
    const radius = Math.max(18, distance * 2);
    if (Math.abs(target.x) + radius > course.size / 2 || Math.abs(target.z) + radius > course.size / 2) {
      throw new ContourEditError('Keep contour edits clear of the map edge.');
    }
    if (crossesCliff(course, target, target, radius + CLIFF_BLEND_WIDTH) ||
        course.lakes.some(lake => contourBrushTouchesBoundary(target, radius, lakeBoundary(lake)))) {
      throw new ContourEditError('Keep contour edits clear of cliffs and lakes.');
    }
    if (Math.abs(elevation(working, source.x, source.z) - level) > 1.5) {
      throw new ContourEditError('Select an existing contour before moving it.');
    }
    const targetHeight = elevation(working, target.x, target.z);
    if (Math.abs(targetHeight - level) < 0.05) throw new ContourEditError('Move the contour across the slope, not along it.');
    if (Math.abs(targetHeight - level) >= 9.5) throw new ContourEditError('A contour cannot be moved onto or across another contour.');
    const side = Math.sign(targetHeight - level);
    const steps = Math.ceil(distance);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const height = elevation(working, source.x + (target.x - source.x) * t, source.z + (target.z - source.z) * t);
      if (Math.abs(height - level) >= 9.5 || (i > 2 && (height - level) * side < -0.5)) {
        throw new ContourEditError('A contour cannot be moved onto or across another contour.');
      }
    }
    working.contourEdits.push({ level, source: { ...source }, target: { ...target }, radius, targetHeight });
  }
  return working.contourEdits;
}

function irregularEdge(shape, angle) {
  return 1 + 0.2 * Math.sin(shape.lobes1 * angle + shape.phase1) + 0.13 * Math.sin(shape.lobes2 * angle + shape.phase2);
}

function irregularBoundaryPoint(shape, radiusX, radiusZ, angle, distance) {
  const edge = irregularEdge(shape, angle) * distance;
  const localX = Math.cos(angle) * radiusX * edge;
  const localZ = Math.sin(angle) * radiusZ * edge;
  return { x: shape.x + localX * shape.cos - localZ * shape.sin, z: shape.z + localX * shape.sin + localZ * shape.cos };
}

export function lakeShorePoint(lake, angle, distance = 1) {
  return irregularBoundaryPoint(lake, lake.radiusX, lake.radiusZ, angle, distance);
}

export function lakeBoundary(lake) {
  return lake.boundary || Array.from({ length: FOREST_BOUNDARY_POINTS }, (_, i) =>
    lakeShorePoint(lake, i * Math.PI * 2 / FOREST_BOUNDARY_POINTS));
}

export function copyLakeLayout(layout) {
  return layout.map(entry => ({
    source: entry.source,
    ...(entry.source === null ? { center: { x: entry.center.x, z: entry.center.z } } : {}),
    boundary: entry.boundary && entry.boundary.map(({ x, z }) => ({ x, z }))
  }));
}

export function lakeLayoutError(course, layout) {
  if (!Array.isArray(layout) || layout.length > MAX_LAKES) return `Use at most ${MAX_LAKES} lakes.`;
  const sources = new Set();
  const boundaries = [];
  const natural = { ...course, lakes: [] };
  for (const entry of layout) {
    if (!entry || (entry.source !== null && (!Number.isInteger(entry.source) ||
      entry.source < 0 || entry.source >= course.generatedLakes.length || sources.has(entry.source)))) {
      return 'Invalid lake source.';
    }
    if (entry.source !== null) sources.add(entry.source);
    const base = entry.source === null ? null : course.generatedLakes[entry.source];
    if (entry.boundary === null) {
      if (!base) return 'A new lake needs a boundary.';
      boundaries.push(lakeBoundary(base));
      continue;
    }
    const error = forestValidationError({ size: course.size, groves: [null] }, [entry.boundary]);
    if (error) return error.replace(/forest/gi, match => match[0] === 'F' ? 'Lake' : 'lake');
    const center = base || entry.center;
    if (!center || !Number.isFinite(center.x) || !Number.isFinite(center.z) ||
      !insideForestBoundary(entry.boundary, center.x, center.z)) return 'The lake boundary must surround its centre.';
    const limit = course.size / 2 - 5;
    if (entry.boundary.some(point => Math.abs(point.x) > limit || Math.abs(point.z) > limit)) {
      return 'Lake boundaries must be at least 5 metres inside the map.';
    }
    for (const cliff of course.cliffs) {
      if (insideForestBoundary(entry.boundary, cliff.start.x, cliff.start.z) ||
          insideForestBoundary(entry.boundary, cliff.end.x, cliff.end.z) ||
          entry.boundary.some((point, index) =>
            segmentDistance(point, entry.boundary[(index + 1) % entry.boundary.length], cliff.start, cliff.end) < CLIFF_BLEND_WIDTH + 1)) {
        return 'Lakes must stay clear of cliffs.';
      }
    }
    const level = base ? base.level : elevation(natural, center.x, center.z);
    for (const point of [center, ...entry.boundary.filter((_, index) => index % 4 === 0)]) {
      const gradient = elevationGradient(natural, point.x, point.z);
      if (Math.hypot(gradient.x, gradient.z) > 0.06 || Math.abs(elevation(natural, point.x, point.z) - level) > 2.5) {
        return 'Lakes need relatively flat ground.';
      }
    }
    boundaries.push(entry.boundary);
  }
  for (let i = 0; i < boundaries.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = boundaries[i], b = boundaries[j];
      if (insideForestBoundary(a, b[0].x, b[0].z) || insideForestBoundary(b, a[0].x, a[0].z) ||
        a.some((point, ai) => b.some((other, bi) =>
          segmentDistance(point, a[(ai + 1) % a.length], other, b[(bi + 1) % b.length]) < 1))) {
        return 'Lakes cannot overlap.';
      }
    }
  }
  if ((course.contourEdits || []).some(edit =>
    boundaries.some(boundary => contourBrushTouchesBoundary(edit.target, edit.radius, boundary)))) {
    return 'Lakes must stay clear of edited contours.';
  }
  return null;
}

export function applyLakeLayout(course, layout) {
  course.lakeLayout = copyLakeLayout(layout);
  const natural = { ...course, lakes: [] };
  course.lakes = course.lakeLayout.map(entry => {
    const base = entry.source === null ? null : course.generatedLakes[entry.source];
    if (!entry.boundary) return { ...base };
    const center = base || entry.center;
    const boundary = entry.boundary;
    return {
      x: center.x, z: center.z, level: base ? base.level : elevation(natural, center.x, center.z), boundary,
      bounds: {
        minX: Math.min(...boundary.map(point => point.x)), maxX: Math.max(...boundary.map(point => point.x)),
        minZ: Math.min(...boundary.map(point => point.z)), maxZ: Math.max(...boundary.map(point => point.z))
      }
    };
  });
}

export function groveBoundaryPoint(grove, angle, distance = 1) {
  return irregularBoundaryPoint(grove, grove.radius * grove.scaleX, grove.radius * grove.scaleZ, angle, distance);
}

export function forestBoundary(course, index) {
  return course.forestEdits[index] || Array.from({ length: FOREST_BOUNDARY_POINTS }, (_, i) =>
    groveBoundaryPoint(course.groves[index], i * Math.PI * 2 / FOREST_BOUNDARY_POINTS));
}

export function forestValidationError(course, edits) {
  if (!Array.isArray(edits) || edits.length !== course.groves.length) return 'Invalid forest areas.';
  for (const boundary of edits) {
    if (boundary === null) continue;
    if (!Array.isArray(boundary) || boundary.length !== FOREST_BOUNDARY_POINTS) return 'Invalid forest boundary.';
    if (boundary.some(point => !point || !Number.isFinite(point.x) || !Number.isFinite(point.z) ||
      Math.abs(point.x) > course.size || Math.abs(point.z) > course.size)) {
      return 'Forest boundary points must remain near the map.';
    }
    let area = 0;
    for (let i = 0; i < boundary.length; i++) {
      const a = boundary[i];
      const b = boundary[(i + 1) % boundary.length];
      if (Math.hypot(a.x - b.x, a.z - b.z) < 0.1) return 'Forest boundary points must be apart.';
      area += a.x * b.z - b.x * a.z;
      for (let j = i + 2; j < boundary.length; j++) {
        if (i === 0 && j === boundary.length - 1) continue;
        if (segmentDistance(a, b, boundary[j], boundary[(j + 1) % boundary.length]) < 1e-7) {
          return 'Forest boundaries cannot cross themselves.';
        }
      }
    }
    if (Math.abs(area) < 200) return 'The forest area is too small.';
  }
  return null;
}

export function insideForestBoundary(boundary, x, z) {
  let inside = false;
  for (let i = 0, j = boundary.length - 1; i < boundary.length; j = i++) {
    const a = boundary[i];
    const b = boundary[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function lakeDistance(lake, x, z) {
  const dx = x - lake.x;
  const dz = z - lake.z;
  const nx = (dx * lake.cos + dz * lake.sin) / lake.radiusX;
  const nz = (-dx * lake.sin + dz * lake.cos) / lake.radiusZ;
  const distance = Math.hypot(nx, nz);
  if (distance >= GROVE_EXTENT * 1.3) return distance;
  return distance / irregularEdge(lake, Math.atan2(nz, nx));
}

export function inLake(course, x, z) {
  return course.lakes.some(lake => lakeContains(lake, x, z));
}

function lakeContains(lake, x, z) {
  return lake.boundary
    ? x >= lake.bounds.minX && x <= lake.bounds.maxX && z >= lake.bounds.minZ && z <= lake.bounds.maxZ &&
      insideForestBoundary(lake.boundary, x, z)
    : lakeDistance(lake, x, z) <= 1;
}

export function waterState(course, x, z) {
  const lake = course.lakes.find(candidate => lakeContains(candidate, x, z));
  if (!lake) return 'land';
  const shoreLimit = 5;
  const limitSquared = shoreLimit ** 2 + 1e-9;
  if (lake.boundary) {
    const point = { x, z };
    for (let i = 0; i < lake.boundary.length; i++) {
      if (pointSegmentDistance(point, lake.boundary[i], lake.boundary[(i + 1) % lake.boundary.length]) <= shoreLimit) return 'wading';
    }
    return 'swimming';
  }
  const count = 128;
  const step = Math.PI * 2 / count;
  function distanceSquared(angle) {
    const point = lakeShorePoint(lake, angle);
    return (point.x - x) ** 2 + (point.z - z) ** 2;
  }
  const samples = Array.from({ length: count }, (_, i) => distanceSquared(i * step));
  if (samples.some(distance => distance <= limitSquared)) return 'wading';
  const maximumStep = Math.max(lake.radiusX, lake.radiusZ) *
    (GROVE_EXTENT + 0.2 * Math.abs(lake.lobes1) + 0.13 * Math.abs(lake.lobes2)) * step / 2;
  if (samples.every(distance => distance > (shoreLimit + maximumStep) ** 2)) return 'swimming';
  // Refine each local minimum so irregular shores use the nearest edge, not the radial distance.
  const ratio = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < count; i++) {
    if (samples[i] > samples[(i + count - 1) % count] || samples[i] > samples[(i + 1) % count]) continue;
    let left = (i - 1) * step;
    let right = (i + 1) * step;
    let a = right - ratio * (right - left);
    let b = left + ratio * (right - left);
    let da = distanceSquared(a), db = distanceSquared(b);
    for (let iteration = 0; iteration < 36; iteration++) {
      if (da < db) {
        right = b; b = a; db = da;
        a = right - ratio * (right - left); da = distanceSquared(a);
      } else {
        left = a; a = b; da = db;
        b = left + ratio * (right - left); db = distanceSquared(b);
      }
    }
    if (Math.min(da, db) <= limitSquared) return 'wading';
  }
  return 'swimming';
}

export function trackValidationError(course, tracks) {
  if (!Array.isArray(tracks) || tracks.length > MAX_TRACKS) return `Use at most ${MAX_TRACKS} tracks.`;
  let count = 0;
  let totalLength = 0;
  const limit = course.size / 2 - TRACK_HALF_WIDTH - 1;
  for (const track of tracks) {
    if (!Array.isArray(track) || track.length < 2) return 'Each track needs at least two points.';
    count += track.length;
    if (count > MAX_TRACK_POINTS) return `Use at most ${MAX_TRACK_POINTS} track points in total.`;
    for (let i = 0; i < track.length; i++) {
      const point = track[i];
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z) ||
          Math.abs(point.x) > limit || Math.abs(point.z) > limit) return 'Track points must be inside the map.';
      if (i === 0) continue;
      const previous = track[i - 1];
      const length = Math.hypot(point.x - previous.x, point.z - previous.z);
      if (length < 1) return 'Track points must be at least one metre apart.';
      totalLength += length;
      if (totalLength > course.size * 12) return 'The total length of the tracks is too large.';
      if (crossesCliff(course, previous, point, TRACK_HALF_WIDTH + 1.5)) return 'Tracks cannot cross or run too close to cliffs.';
    }
  }
  return null;
}

function elevationGradient(course, x, z) {
  let dx = 0;
  let dz = 0;
  for (const peak of course.peaks) {
    const px = x - peak.x;
    const pz = z - peak.z;
    const radiusSquared = peak.radius * peak.radius;
    const factor = -2 * peak.height / radiusSquared * Math.exp(-(px * px + pz * pz) / radiusSquared);
    dx += factor * px;
    dz += factor * pz;
  }
  return { x: dx, z: dz };
}

export function inGrove(grove, x, z) {
  const dx = x - grove.x;
  const dz = z - grove.z;
  const nx = (dx * grove.cos + dz * grove.sin) / (grove.radius * grove.scaleX);
  const nz = (-dx * grove.sin + dz * grove.cos) / (grove.radius * grove.scaleZ);
  const distanceSquared = nx * nx + nz * nz;
  if (distanceSquared >= GROVE_EXTENT * GROVE_EXTENT) return false;
  const angle = Math.atan2(nz, nx);
  const edge = irregularEdge(grove, angle);
  return distanceSquared < edge * edge;
}

export function inForest(course, x, z) {
  return course.groves.some((grove, index) => course.forestEdits?.[index]
    ? insideForestBoundary(course.forestEdits[index], x, z) : inGrove(grove, x, z));
}

export function onTrack(course, x, z, margin = 0) {
  const radius = TRACK_HALF_WIDTH + margin;
  for (const track of course.tracks) {
    for (let i = 1; i < track.length; i++) {
      const start = track[i - 1];
      const end = track[i];
      if (x < Math.min(start.x, end.x) - radius || x > Math.max(start.x, end.x) + radius ||
          z < Math.min(start.z, end.z) - radius || z > Math.max(start.z, end.z) + radius) continue;
      if (pointSegmentDistance({ x, z }, start, end) <= radius) return true;
    }
  }
  return false;
}

export function nearbyControlIndex(course, x, z) {
  return course.controls.findIndex(control => !control.found && Math.hypot(control.x - x, control.z - z) < 12);
}

export function punchControl(course, x, z) {
  const index = nearbyControlIndex(course, x, z);
  if (index < 0) return null;
  const control = course.controls[index];
  control.found = true;
  return { index, number: control.number, points: controlPoints(control.number) };
}

export function recordTrackPoint(track, position) {
  const last = track[track.length - 1];
  if (!last || last.x !== position.x || last.z !== position.z) {
    track.push({ x: position.x, z: position.z });
  }
}

export function movementSpeed({ running, stamina, forest, slope, multiplier = 1, track = false, water = false, swimming = false, map = false, assistedMap = false, compass = false, time = false, speedSettings = DEFAULT_SPEED_SETTINGS }) {
  const s = speedSettings;
  const base = running && stamina > 0 ? s.running : s.walking;
  const aidFactor = 1 - ((map ? (assistedMap ? s.assistedMap : s.map) : 0) + (compass ? s.compass : 0) + (time ? s.watch : 0)) / 100;
  const terrain = swimming ? s.wading / 100 * (s.swimming / 100) : water ? s.wading / 100 : track ? s.track / 100 : forest ? s.forest / 100 : 1;
  return base * multiplier * terrain * Math.max(s.uphillMinimum / 100, 1 - Math.max(0, slope) * s.uphill / 100) * aidFactor;
}

export function scoreResult(points, secondsRemaining) {
  const penalty = Math.max(0, Math.ceil(-secondsRemaining / 60)) * 10;
  return { points, penalty, total: Math.max(0, points - penalty) };
}

export function formatTime(seconds) {
  const value = Math.ceil(Math.abs(seconds));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const rest = value % 60;
  return `${seconds < 0 ? '+' : ''}${hours ? `${hours}:` : ''}${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}
