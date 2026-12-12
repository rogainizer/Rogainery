import { DEFAULT_POSITION_MAP_PENALTY, ContourEditError, applyLakeLayout, controlLayoutError, copyContourEdits, copyLakeLayout, createCourse, forestValidationError, lakeLayoutError, prepareContourEdits, trackValidationError, validCourseSettings, validPositionMapPenalty } from './course.js';
import { DEFAULT_SPEED_SETTINGS, speedSettingsError } from './speed-settings.js';

function sameTerrain(actual, expected) {
  if (typeof expected === 'number') {
    return typeof actual === 'number' && Number.isFinite(actual) && Math.abs(actual - expected) < 1e-7;
  }
  if (!expected || typeof expected !== 'object') return actual === expected;
  if (!actual || typeof actual !== 'object' || Array.isArray(actual) !== Array.isArray(expected)) return false;
  const keys = Object.keys(expected);
  return Object.keys(actual).length === keys.length && keys.every(key => sameTerrain(actual[key], expected[key]));
}

export function saveMapData(course) {
  return {
    format: 'rogainery-map',
    version: 1,
    settings: {
      seed: course.seed, size: course.size, hills: course.hills, forest: course.forest,
      controls: course.generatedControls, duration: course.duration
    },
    terrain: { peaks: course.peaks, groves: course.groves, cliffs: course.cliffs, lakes: course.generatedLakes },
    positionMapPenalty: course.positionMapPenalty,
    speedSettings: { ...course.speedSettings },
    contourEdits: copyContourEdits(course.contourEdits),
    lakeLayout: copyLakeLayout(course.lakeLayout),
    forestEdits: course.forestEdits.map(boundary => boundary && boundary.map(({ x, z }) => ({ x, z }))),
    tracks: course.tracks.map(track => track.map(({ x, z }) => ({ x, z }))),
    layout: {
      start: { ...course.start },
      controls: course.controls.map(({ x, z, number }) => ({ x, z, number }))
    }
  };
}

export function readMapData(data) {
  if (!data || data.format !== 'rogainery-map' || data.version !== 1) {
    throw new Error('This is not a supported Rogainery map file.');
  }
  if (!validCourseSettings(data.settings)) throw new Error('The saved map has invalid course settings.');
  const { seed, size, hills, forest, controls, duration } = data.settings;
  const settings = { seed, size, hills, forest, controls, duration };
  const course = createCourse(settings);
  const positionMapPenalty = data.positionMapPenalty === undefined ? DEFAULT_POSITION_MAP_PENALTY : data.positionMapPenalty;
  if (!validPositionMapPenalty(positionMapPenalty)) throw new Error('Invalid position map penalty.');
  const speedSettings = data.speedSettings === undefined ? DEFAULT_SPEED_SETTINGS : data.speedSettings;
  const speedError = speedSettingsError(speedSettings);
  if (speedError) throw new Error(`Invalid saved speed settings: ${speedError}`);
  const terrain = { peaks: course.peaks, groves: course.groves, cliffs: course.cliffs, lakes: course.lakes };
  if (!sameTerrain(data.terrain, terrain)) {
    throw new Error('The saved terrain is incompatible with this version of the game.');
  }
  const trackError = trackValidationError(course, data.tracks);
  if (trackError) throw new Error(`Invalid saved tracks: ${trackError}`);
  const layoutError = controlLayoutError(course, data.layout?.start, data.layout?.controls);
  if (layoutError) throw new Error(`Invalid saved controls: ${layoutError}`);
  const forestEdits = data.forestEdits === undefined ? course.forestEdits : data.forestEdits;
  const forestError = forestValidationError(course, forestEdits);
  if (forestError) throw new Error(`Invalid saved forest: ${forestError}`);
  const lakeLayout = data.lakeLayout === undefined ? course.lakeLayout : data.lakeLayout;
  const lakeError = lakeLayoutError(course, lakeLayout);
  if (lakeError) throw new Error(`Invalid saved lakes: ${lakeError}`);
  applyLakeLayout(course, lakeLayout);
  let contourEdits;
  try {
    contourEdits = prepareContourEdits(course, data.contourEdits === undefined ? [] : data.contourEdits);
  } catch (error) {
    if (!(error instanceof ContourEditError)) throw error;
    throw new Error(`Invalid saved contours: ${error.message}`);
  }
  return {
    settings,
    positionMapPenalty,
    speedSettings: { ...speedSettings },
    contourEdits: copyContourEdits(contourEdits),
    lakeLayout: copyLakeLayout(lakeLayout),
    tracks: data.tracks.map(track => track.map(({ x, z }) => ({ x, z }))),
    forestEdits: forestEdits.map(boundary => boundary && boundary.map(({ x, z }) => ({ x, z }))),
    layout: {
      start: { x: data.layout.start.x, z: data.layout.start.z },
      controls: data.layout.controls.map(({ x, z, number }) => ({ x, z, number }))
    }
  };
}
