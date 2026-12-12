import * as THREE from 'three';
import { DEFAULT_POSITION_MAP_PENALTY, ContourEditError, FOREST_BOUNDARY_POINTS, MAX_LAKES, TRACK_HALF_WIDTH, applyLakeLayout, cliffElevation, controlLayoutError, controlPoints, copyContourEdits, copyLakeLayout, createCourse, crossesCliff, elevation, forestBoundary, forestValidationError, formatTime, groveBoundaryPoint, inForest, inGrove, inLake, insideForestBoundary, lakeBoundary, lakeLayoutError, lakeShorePoint, movementSpeed, nearbyControlIndex, onTrack, prepareContourEdits, punchControl, recordTrackPoint, scoreResult, trackValidationError, validPositionMapPenalty, waterState } from './course.js';
import { createForest, moveAroundTrunks } from './trees.js';
import { MultiplayerConnection } from './multiplayer.js';
import { contourHandlePoints, drawContourPaths, drawMapContours, traceContours } from './contours.js';
import { readMapData, saveMapData } from './saved-map.js';
import { DEFAULT_SPEED_SETTINGS, SPEED_FIELDS, speedSettingsError } from './speed-settings.js';
import { createMapHistory } from './map-history.js';
import './style.css';

const $ = id => document.getElementById(id);
const canvas = $('map');
const ctx = canvas.getContext('2d');
const eventMapCtx = $('event-map-canvas').getContext('2d');
const trailCanvas = document.createElement('canvas');
trailCanvas.width = canvas.width;
trailCanvas.height = canvas.height;
const trailCtx = trailCanvas.getContext('2d');
const world = $('world');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xc8d7ce);
scene.fog = new THREE.Fog(0xc8d7ce, 220, 1000);
const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 2000);
camera.rotation.order = 'YXZ';
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = false;
world.appendChild(renderer.domElement);
scene.add(new THREE.HemisphereLight(0xeaf4e5, 0x526045, 2.2));
const sun = new THREE.DirectionalLight(0xffedcc, 2.1);
sun.position.set(-200, 300, 100);
scene.add(sun);

let terrainGroup = new THREE.Group();
scene.add(terrainGroup);
let course;
let contourPaths;
let route = [];
let actualRoute = [];
let showActualRoute = true;
let state = 'planning';
let player = { x: 0, z: 0, yaw: 0, pitch: 0, stamina: 100, points: 0 };
let startTime = 0;
let previousTime = performance.now();
let remaining = 0;
let positionMapPenaltySeconds = 0;
const keys = new Set();
const markers = [];
let dragging = false;
let lastPointer = null;
let hadPointerLock = false;
let startFlagTexture;
let startMarker;
let terrainHeight;
let treeTrunks = [];
let hadFullscreen = false;
const aids = { map: false, compass: false, time: false };
let assistedMap = false;
const resultColors = ['#2862a2', '#d06536', '#8e46a4', '#30805a', '#b14966', '#806128', '#287e88', '#734a43',
  '#6c78bd', '#be7d20', '#b75892', '#518546', '#4d6091', '#a06551', '#6f7750', '#985dba'];
let multiplayer = null;
let multiplayerResults = null;
let networkNoticeTimer;
let confirmingQuit = false;
let editingTracks = false;
let selectedTrack = -1;
let movingTrackPoint = -1;
let insertingTrackPoint = false;
let draftTrack = null;
let editingControls = false;
let selectedControl = -1;
let controlEditAction = null;
let editingForest = false;
let selectedForest = -1;
let movingForestPoint = -1;
let editingLakes = false;
let selectedLake = -1;
let movingLakePoint = -1;
let addingLake = false;
let lakeCenter = null;
let editingContours = false;
let selectedContour = -1;
let contourMove = null;
let loadingMapFile = false;
let selectedMap = false;
let serverMaps = [];
const mapHistory = createMapHistory();
const remotePlayers = new Map();

function isPlaying() {
  return state === 'waiting' || state === 'active';
}

function canQuitGame() {
  return isPlaying() || state === 'waiting-results';
}

function resize() {
  const { width, height } = world.getBoundingClientRect();
  if (!width || !height) return;
  renderer.setSize(width, height);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(world);

function disposeTerrain() {
  terrainGroup.traverse(object => {
    if (object.geometry) object.geometry.dispose();
    if (object.material) {
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.map) material.map.dispose();
        material.dispose();
      }
    }
  });
  scene.remove(terrainGroup);
  terrainGroup = new THREE.Group();
  scene.add(terrainGroup);
  markers.length = 0;
  startFlagTexture = null;
  startMarker = null;
}

function setStartFlagLabel(text) {
  const label = startFlagTexture.image;
  const context = label.getContext('2d');
  context.clearRect(0, 0, label.width, label.height);
  context.beginPath();
  context.moveTo(256, 12);
  context.lineTo(500, 244);
  context.lineTo(12, 244);
  context.closePath();
  context.fillStyle = '#e8c065';
  context.fill();
  context.strokeStyle = '#304b3b';
  context.lineWidth = 12;
  context.stroke();
  context.fillStyle = '#24352a';
  context.font = 'bold 68px sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, 256, 191, 320);
  startFlagTexture.needsUpdate = true;
}

function createTerrain() {
  disposeTerrain();
  const { size } = course;
  const divisions = 128;
  const geometry = new THREE.PlaneGeometry(size, size, divisions, divisions);
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  const colors = [];
  const color = new THREE.Color();
  function terrainColor(x, z, height) {
    color.set(inForest(course, x, z) ? 0x7d9161 : 0xa3ae7e);
    color.multiplyScalar(0.94 + Math.min(height / 300, 0.15));
    return [color.r, color.g, color.b];
  }
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    const height = elevation(course, x, z);
    positions.setY(i, height);
    colors.push(...terrainColor(x, z, height));
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  const splitCells = new Map();
  const seamPositions = new Map(course.cliffs.map(cliff => [cliff, [0, 1]]));
  const indices = geometry.index.array;
  const remainingIndices = [];
  const splitPositions = [];
  const splitColors = [];
  function signedDistance(point, cliff) {
    return -(point.x - cliff.start.x) * (cliff.end.z - cliff.start.z) +
      (point.z - cliff.start.z) * (cliff.end.x - cliff.start.x);
  }
  function alongCliff(point, cliff) {
    const dx = cliff.end.x - cliff.start.x;
    const dz = cliff.end.z - cliff.start.z;
    return ((point.x - cliff.start.x) * dx + (point.z - cliff.start.z) * dz) / (dx * dx + dz * dz);
  }
  function clipTriangle(triangle, cliff, side) {
    const clipped = [];
    for (let i = 0; i < triangle.length; i++) {
      const a = triangle[i];
      const b = triangle[(i + 1) % triangle.length];
      const da = signedDistance(a, cliff) * side;
      const db = signedDistance(b, cliff) * side;
      if (da >= 0) clipped.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
        const t = da / (da - db);
        clipped.push({ x: THREE.MathUtils.lerp(a.x, b.x, t), z: THREE.MathUtils.lerp(a.z, b.z, t) });
      }
    }
    const result = [];
    for (let i = 0; i < clipped.length; i++) {
      const a = clipped[i];
      const b = clipped[(i + 1) % clipped.length];
      result.push(a);
      if (Math.abs(signedDistance(a, cliff)) > 1e-6 || Math.abs(signedDistance(b, cliff)) > 1e-6) continue;
      const ta = alongCliff(a, cliff);
      const tb = alongCliff(b, cliff);
      const ends = [0, 1].filter(t => t > Math.min(ta, tb) + 1e-10 && t < Math.max(ta, tb) - 1e-10);
      ends.sort((a, b) => ta < tb ? a - b : b - a);
      for (const t of ends) result.push({ x: THREE.MathUtils.lerp(cliff.start.x, cliff.end.x, t), z: THREE.MathUtils.lerp(cliff.start.z, cliff.end.z, t) });
    }
    return result;
  }
  for (let cell = 0; cell < divisions * divisions; cell++) {
    const faces = [];
    let split = false;
    for (let half = 0; half < 2; half++) {
      const offset = cell * 6 + half * 3;
      const triangle = Array.from({ length: 3 }, (_, i) => {
        const index = indices[offset + i];
        return { x: positions.getX(index), z: positions.getZ(index), y: positions.getY(index) };
      });
      const cliff = course.cliffs.find(candidate => {
        const signs = triangle.map(point => signedDistance(point, candidate));
        const along = triangle.map(point => alongCliff(point, candidate));
        return Math.min(...signs) < -1e-6 && Math.max(...signs) > 1e-6 && Math.min(...along) < 1 && Math.max(...along) > 0;
      });
      if (!cliff) {
        faces.push(triangle);
        continue;
      }
      split = true;
      for (const side of [-1, 1]) {
        const polygon = clipTriangle(triangle, cliff, side).map(point => {
          const onSeam = Math.abs(signedDistance(point, cliff)) <= 1e-6;
          const t = alongCliff(point, cliff);
          if (onSeam && t >= 0 && t <= 1) seamPositions.get(cliff).push(t);
          return { x: point.x, z: point.z, y: onSeam ? cliffElevation(course, cliff, t, -side) : elevation(course, point.x, point.z) };
        });
        for (let i = 1; i < polygon.length - 1; i++) faces.push([polygon[0], polygon[i], polygon[i + 1]]);
      }
    }
    if (!split) {
      for (let i = 0; i < 6; i++) remainingIndices.push(indices[cell * 6 + i]);
      continue;
    }
    splitCells.set(cell, faces);
    for (const face of faces) for (const point of face) {
      splitPositions.push(point.x, point.y, point.z);
      splitColors.push(...terrainColor(point.x, point.z, point.y));
    }
  }
  geometry.setIndex(remainingIndices);
  geometry.computeVertexNormals();
  const ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  ground.name = 'terrain';
  terrainGroup.add(ground);
  if (splitPositions.length) {
    const splitGeometry = new THREE.BufferGeometry();
    splitGeometry.setAttribute('position', new THREE.Float32BufferAttribute(splitPositions, 3));
    splitGeometry.setAttribute('color', new THREE.Float32BufferAttribute(splitColors, 3));
    splitGeometry.computeVertexNormals();
    const cliffGround = new THREE.Mesh(splitGeometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
    cliffGround.name = 'cliff terrain';
    terrainGroup.add(cliffGround);
  }

  for (const lake of course.lakes) {
    const vertices = [];
    let triangles;
    if (lake.boundary) {
      const points = lake.boundary.map(point => new THREE.Vector2(point.x - lake.x, point.z - lake.z));
      for (const point of points) vertices.push(point.x, 0, point.y);
      triangles = THREE.ShapeUtils.triangulateShape(points, []).flat();
    } else {
      const segments = 128;
      vertices.push(0, 0, 0);
      triangles = [];
      for (let i = 0; i < segments; i++) {
        const point = lakeShorePoint(lake, i * Math.PI * 2 / segments);
        vertices.push(point.x - lake.x, 0, point.z - lake.z);
        triangles.push(0, i + 1, (i + 1) % segments + 1);
      }
    }
    const lakeGeometry = new THREE.BufferGeometry();
    lakeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    lakeGeometry.setIndex(triangles);
    lakeGeometry.computeVertexNormals();
    const water = new THREE.Mesh(lakeGeometry, new THREE.MeshStandardMaterial({ color: 0x6098ac, roughness: 0.3, metalness: 0.05, side: THREE.DoubleSide }));
    water.position.set(lake.x, lake.level + 0.03, lake.z);
    water.name = 'lake';
    terrainGroup.add(water);
  }

  function surfaceHeight(x, z) {
    const gx = THREE.MathUtils.clamp((x / size + 0.5) * divisions, 0, divisions - 0.000001);
    const gz = THREE.MathUtils.clamp((z / size + 0.5) * divisions, 0, divisions - 0.000001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const faces = splitCells.get(iz * divisions + ix);
    if (faces) {
      for (const [a, b, c] of faces) {
        const denominator = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
        if (Math.abs(denominator) < 1e-10) continue;
        const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / denominator;
        const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / denominator;
        const w = 1 - u - v;
        if (u >= -1e-9 && v >= -1e-9 && w >= -1e-9) return u * a.y + v * b.y + w * c.y;
      }
      throw new Error('Unable to find terrain surface for a track.');
    }
    const h00 = positions.getY(iz * (divisions + 1) + ix);
    const h10 = positions.getY(iz * (divisions + 1) + ix + 1);
    const h01 = positions.getY((iz + 1) * (divisions + 1) + ix);
    const h11 = positions.getY((iz + 1) * (divisions + 1) + ix + 1);
    return fx + fz <= 1
      ? h00 * (1 - fx - fz) + h10 * fx + h01 * fz
      : h10 * (1 - fz) + h01 * (1 - fx) + h11 * (fx + fz - 1);
  }
  terrainHeight = surfaceHeight;

  const trackVertices = [];
  for (const track of course.tracks) {
    const centerline = [track[0]];
    for (let i = 1; i < track.length; i++) {
      const a = track[i - 1];
      const b = track[i];
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2);
      for (let j = 1; j <= steps; j++) {
        centerline.push({ x: THREE.MathUtils.lerp(a.x, b.x, j / steps), z: THREE.MathUtils.lerp(a.z, b.z, j / steps) });
      }
    }
    const sides = centerline.map((point, i) => {
      const previous = centerline[Math.max(0, i - 1)];
      const next = centerline[Math.min(centerline.length - 1, i + 1)];
      let dx = next.x - previous.x;
      let dz = next.z - previous.z;
      if (Math.hypot(dx, dz) < 1e-8) {
        dx = next.x - point.x;
        dz = next.z - point.z;
      }
      const length = Math.hypot(dx, dz);
      return [-1, 1].map(side => {
        const x = point.x - side * dz / length * TRACK_HALF_WIDTH;
        const z = point.z + side * dx / length * TRACK_HALF_WIDTH;
        return [x, surfaceHeight(x, z) + 0.15, z];
      });
    });
    for (let i = 1; i < sides.length; i++) {
      trackVertices.push(...sides[i - 1][0], ...sides[i - 1][1], ...sides[i][0]);
      trackVertices.push(...sides[i - 1][1], ...sides[i][1], ...sides[i][0]);
    }
  }
  const trackGeometry = new THREE.BufferGeometry();
  trackGeometry.setAttribute('position', new THREE.Float32BufferAttribute(trackVertices, 3));
  trackGeometry.computeVertexNormals();
  const trackMesh = new THREE.Mesh(trackGeometry, new THREE.MeshStandardMaterial({ color: 0x9a8060, roughness: 1, side: THREE.DoubleSide }));
  trackMesh.name = 'terrain tracks';
  terrainGroup.add(trackMesh);

  const cliffVertices = [];
  for (const cliff of course.cliffs) {
    const seams = seamPositions.get(cliff).sort((a, b) => a - b).filter((t, i, values) => i === 0 || t - values[i - 1] > 1e-8);
    for (let i = 1; i < seams.length; i++) {
      const t1 = seams[i - 1];
      const t2 = seams[i];
      const x1 = THREE.MathUtils.lerp(cliff.start.x, cliff.end.x, t1);
      const z1 = THREE.MathUtils.lerp(cliff.start.z, cliff.end.z, t1);
      const x2 = THREE.MathUtils.lerp(cliff.start.x, cliff.end.x, t2);
      const z2 = THREE.MathUtils.lerp(cliff.start.z, cliff.end.z, t2);
      const bottom1 = cliffElevation(course, cliff, t1, -1);
      const bottom2 = cliffElevation(course, cliff, t2, -1);
      const top1 = cliffElevation(course, cliff, t1, 1);
      const top2 = cliffElevation(course, cliff, t2, 1);
      cliffVertices.push(
        x1, bottom1, z1, x2, bottom2, z2, x1, top1, z1,
        x2, bottom2, z2, x2, top2, z2, x1, top1, z1
      );
    }
  }
  const cliffGeometry = new THREE.BufferGeometry();
  cliffGeometry.setAttribute('position', new THREE.Float32BufferAttribute(cliffVertices, 3));
  cliffGeometry.computeVertexNormals();
  const cliffMesh = new THREE.Mesh(cliffGeometry, new THREE.MeshStandardMaterial({ color: 0x6a6b60, roughness: 1, side: THREE.DoubleSide }));
  cliffMesh.name = 'cliffs';
  terrainGroup.add(cliffMesh);

  const forest = createForest(course, surfaceHeight);
  treeTrunks = forest.userData.trunks;
  terrainGroup.add(forest);

  function addMarker(point, start = false) {
    const group = new THREE.Group();
    const poleHeight = start ? 2.4 : 2.5;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, poleHeight, 6), new THREE.MeshStandardMaterial({ color: 0xe7e1ca }));
    pole.position.y = poleHeight / 2;
    group.add(pole);
    let flag;
    if (start) {
      const label = document.createElement('canvas');
      label.width = 512; label.height = 256;
      startFlagTexture = new THREE.CanvasTexture(label);
      startFlagTexture.colorSpace = THREE.SRGBColorSpace;
      setStartFlagLabel('START');
      flag = new THREE.Sprite(new THREE.SpriteMaterial({ map: startFlagTexture, toneMapped: false }));
      flag.scale.set(3.2, 1.8, 1);
    } else {
      const label = document.createElement('canvas');
      label.width = 256; label.height = 160;
      const labelContext = label.getContext('2d');
      labelContext.fillStyle = '#e67036';
      labelContext.fillRect(0, 0, label.width, label.height);
      labelContext.fillStyle = '#fffaf0';
      labelContext.fillRect(12, 12, 232, 136);
      labelContext.fillStyle = '#24352a';
      labelContext.font = 'bold 100px sans-serif';
      labelContext.textAlign = 'center';
      labelContext.textBaseline = 'middle';
      labelContext.fillText(String(point.number), 128, 83);
      const texture = new THREE.CanvasTexture(label);
      texture.colorSpace = THREE.SRGBColorSpace;
      flag = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, toneMapped: false }));
      flag.scale.set(2.4, 1.6, 1);
    }
    flag.position.y = 3.3;
    group.add(flag);
    group.position.set(point.x, surfaceHeight(point.x, point.z), point.z);
    terrainGroup.add(group);
    return { group, flag };
  }
  startMarker = addMarker(course.start, true);
  course.controls.forEach(control => markers.push(addMarker(control)));
}

function isAtStart() {
  return Math.hypot(course.start.x - player.x, course.start.z - player.z) < 12;
}

function mapPoint(point) {
  return { x: (point.x / course.size + 0.5) * canvas.width, y: (point.z / course.size + 0.5) * canvas.height };
}

function drawEventMap() {
  eventMapCtx.clearRect(0, 0, canvas.width, canvas.height);
  eventMapCtx.drawImage(canvas, 0, 0);
  if (!aids.map || !assistedMap) return;
  eventMapCtx.drawImage(trailCanvas, 0, 0);
  const position = mapPoint(player);
  eventMapCtx.beginPath();
  eventMapCtx.arc(position.x, position.y, 7, 0, Math.PI * 2);
  eventMapCtx.fillStyle = '#2862a2';
  eventMapCtx.fill();
  eventMapCtx.lineWidth = 3;
  eventMapCtx.strokeStyle = '#fff';
  eventMapCtx.stroke();
}

function recordActualPosition() {
  const previous = actualRoute.at(-1);
  recordTrackPoint(actualRoute, player);
  if (!previous || actualRoute.at(-1) === previous) return;
  const from = mapPoint(previous);
  const to = mapPoint(player);
  trailCtx.strokeStyle = '#2862a2';
  trailCtx.lineWidth = 4;
  trailCtx.lineCap = 'round';
  trailCtx.lineJoin = 'round';
  trailCtx.beginPath();
  trailCtx.moveTo(from.x, from.y);
  trailCtx.lineTo(to.x, to.y);
  trailCtx.stroke();
}

function addMapBoundary(shape, boundaryPoint) {
  const points = Array.from({ length: 128 }, (_, i) => mapPoint(boundaryPoint(shape, i * Math.PI * 2 / 128)));
  const last = points[points.length - 1];
  ctx.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const next = points[(i + 1) % points.length];
    ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
  }
  ctx.closePath();
}

function addLakePath(lake) {
  if (!lake.boundary) return addMapBoundary(lake, lakeShorePoint);
  lake.boundary.forEach((point, index) => {
    const p = mapPoint(point);
    if (index === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
}

function drawMap() {
  const width = canvas.width;
  const resolution = 180;
  const groundImage = ctx.createImageData(resolution, resolution);
  const forestImage = ctx.createImageData(resolution, resolution);
  const heights = contourPaths ? null : new Float64Array((resolution + 1) ** 2);
  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const wx = (x / resolution - 0.5) * course.size;
      const wz = (y / resolution - 0.5) * course.size;
      const height = elevation(course, wx, wz);
      if (heights) heights[y * (resolution + 1) + x] = height;
      const shade = Math.min(20, height * 0.18);
      const i = (y * resolution + x) * 4;
      groundImage.data.set([238 - shade, 235 - shade, 215 - shade, 255], i);
      forestImage.data.set([191 - shade, 207 - shade, 174 - shade, 255], i);
    }
  }
  const groundBuffer = document.createElement('canvas');
  groundBuffer.width = groundBuffer.height = resolution;
  groundBuffer.getContext('2d').putImageData(groundImage, 0, 0);
  const forestBuffer = document.createElement('canvas');
  forestBuffer.width = forestBuffer.height = resolution;
  forestBuffer.getContext('2d').putImageData(forestImage, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(groundBuffer, 0, 0, width, width);
  ctx.save();
  ctx.beginPath();
  for (const [index, grove] of course.groves.entries()) {
    const boundary = course.forestEdits[index];
    if (!boundary) addMapBoundary(grove, groveBoundaryPoint);
    else {
      boundary.forEach((point, i) => {
        const p = mapPoint(point);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.closePath();
    }
  }
  ctx.clip();
  ctx.drawImage(forestBuffer, 0, 0, width, width);
  ctx.restore();
  ctx.fillStyle = '#90c0cf';
  for (const lake of course.lakes) {
    ctx.beginPath();
    addLakePath(lake);
    ctx.fill();
  }
  if (heights) {
    for (let i = 0; i <= resolution; i++) {
      const position = (i / resolution - 0.5) * course.size;
      heights[i * (resolution + 1) + resolution] = elevation(course, course.size / 2, position);
      heights[resolution * (resolution + 1) + i] = elevation(course, position, course.size / 2);
    }
    contourPaths = traceContours(heights, resolution + 1, resolution + 1);
  }
  ctx.save();
  // Keep contours off the lake surfaces shown on the map.
  ctx.beginPath();
  ctx.rect(0, 0, width, width);
  for (const lake of course.lakes) addLakePath(lake);
  ctx.clip('evenodd');
  ctx.strokeStyle = '#ae976f';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);
  if (editingLakes && course.lakes[selectedLake]) {
    const boundary = lakeBoundary(course.lakes[selectedLake]);
    ctx.strokeStyle = '#b54f2f'; ctx.lineWidth = 3; ctx.beginPath();
    boundary.forEach((point, index) => {
      const p = mapPoint(point);
      if (index === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath(); ctx.stroke();
    for (let i = 0; i < boundary.length; i += 4) {
      const p = mapPoint(boundary[i]);
      ctx.beginPath(); ctx.arc(p.x, p.y, i === movingLakePoint ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = i === movingLakePoint ? '#b54f2f' : '#fff'; ctx.fill(); ctx.stroke();
    }
  }
  drawMapContours(ctx, contourPaths, width / resolution);
  if (editingContours && selectedContour >= 0) {
    ctx.strokeStyle = '#b54f2f'; ctx.lineWidth = 4;
    drawContourPaths(ctx, [contourPaths[selectedContour]], width / resolution);
    contourHandles(selectedContour).forEach((handle, index) => {
      const point = mapPoint(handle);
      ctx.beginPath(); ctx.arc(point.x, point.y, index === contourMove?.handleIndex ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = index === contourMove?.handleIndex ? '#b54f2f' : '#fff'; ctx.fill(); ctx.stroke();
    });
  }
  ctx.restore();
  ctx.strokeStyle = 'rgba(107, 121, 102, .16)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(i * width / 6, 0); ctx.lineTo(i * width / 6, width);
    ctx.moveTo(0, i * width / 6); ctx.lineTo(width, i * width / 6);
    ctx.stroke();
  }
  ctx.strokeStyle = '#66584a';
  ctx.lineWidth = 3;
  ctx.setLineDash([7, 5]);
  for (const [index, track] of course.tracks.entries()) {
    ctx.strokeStyle = editingTracks && index === selectedTrack ? '#b54f2f' : '#66584a';
    ctx.lineWidth = editingTracks && index === selectedTrack ? 5 : 3;
    ctx.beginPath();
    const first = mapPoint(track[0]);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < track.length; i++) {
      const point = mapPoint(track[i]);
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  if (editingForest && selectedForest >= 0) {
    const boundary = forestBoundary(course, selectedForest);
    ctx.strokeStyle = '#b54f2f';
    ctx.lineWidth = 3;
    ctx.beginPath();
    boundary.forEach((point, index) => {
      const p = mapPoint(point);
      if (index === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.stroke();
    for (let i = 0; i < boundary.length; i += 4) {
      const p = mapPoint(boundary[i]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, i === movingForestPoint ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = i === movingForestPoint ? '#b54f2f' : '#fff';
      ctx.fill();
      ctx.stroke();
    }
  }
  if (editingTracks) {
    const points = draftTrack || course.tracks[selectedTrack] || [];
    if (draftTrack && draftTrack.length > 1) {
      ctx.strokeStyle = '#b54f2f';
      ctx.lineWidth = 4;
      ctx.beginPath();
      points.forEach((point, index) => {
        const p = mapPoint(point);
        if (index === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }
    points.forEach((point, index) => {
      const p = mapPoint(point);
      ctx.beginPath();
      ctx.arc(p.x, p.y, index === movingTrackPoint ? 7 : 5, 0, Math.PI * 2);
      ctx.fillStyle = index === movingTrackPoint ? '#b54f2f' : '#fff';
      ctx.fill();
      ctx.strokeStyle = '#b54f2f';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }
  ctx.strokeStyle = '#28352f';
  ctx.lineWidth = 4;
  for (const cliff of course.cliffs) {
    const start = mapPoint(cliff.start);
    const end = mapPoint(cliff.end);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    for (let distance = 8; distance < length; distance += 14) {
      const x = start.x + dx * distance / length;
      const y = start.y + dy * distance / length;
      ctx.moveTo(x, y);
      ctx.lineTo(x - dy / length * 8, y + dx / length * 8);
    }
    ctx.stroke();
  }
  if (route.length && !(state === 'finished' && multiplayerResults)) {
    ctx.strokeStyle = '#d17b45';
    ctx.lineWidth = 4;
    ctx.setLineDash([9, 8]);
    ctx.beginPath();
    const start = mapPoint(course.start);
    ctx.moveTo(start.x, start.y);
    route.forEach(point => ctx.lineTo(point.x, point.y));
    ctx.stroke();
    ctx.setLineDash([]);
    route.forEach(point => {
      ctx.fillStyle = '#d17b45';
      ctx.beginPath(); ctx.arc(point.x, point.y, 4, 0, Math.PI * 2); ctx.fill();
    });
  }
  if (state === 'finished' && showActualRoute) {
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const tracks = multiplayerResults
      ? multiplayerResults.map((result, index) => ({ points: result.route, color: resultColors[index] }))
      : [{ points: actualRoute, color: resultColors[0] }];
    for (const track of tracks) {
      if (!track.points.length) continue;
      ctx.strokeStyle = track.color;
      ctx.beginPath();
      const first = mapPoint(track.points[0]);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < track.points.length; i++) {
        const position = mapPoint(track.points[i]);
        ctx.lineTo(position.x, position.y);
      }
      ctx.stroke();
      ctx.fillStyle = track.color;
      ctx.beginPath(); ctx.arc(first.x, first.y, 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
  }
  course.controls.forEach((control, index) => {
    const p = mapPoint(control);
    ctx.strokeStyle = editingControls && index === selectedControl ? '#b54f2f' : control.found ? '#66846b' : '#a44574';
    ctx.lineWidth = editingControls && index === selectedControl ? 7 : 4;
    ctx.beginPath(); ctx.arc(p.x, p.y, 13, 0, Math.PI * 2); ctx.stroke();
    if (control.found) {
      ctx.beginPath(); ctx.moveTo(p.x - 8, p.y - 8); ctx.lineTo(p.x + 8, p.y + 8); ctx.stroke();
    }
    ctx.font = 'bold 17px sans-serif';
    ctx.fillStyle = control.found ? '#66846b' : '#963e6c';
    ctx.fillText(String(control.number), p.x + 17, p.y - 10);
  });
  const start = mapPoint(course.start);
  ctx.strokeStyle = '#a44574'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(start.x, start.y - 15); ctx.lineTo(start.x - 15, start.y + 13); ctx.lineTo(start.x + 15, start.y + 13); ctx.closePath(); ctx.stroke();
  if (editingControls && controlEditAction === 'start') {
    ctx.strokeStyle = '#b54f2f'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(start.x, start.y, 22, 0, Math.PI * 2); ctx.stroke();
  }
  $('control-total').textContent = `${course.controls.length} controls`;
  $('map-scale').textContent = `${Math.round(course.size / 6)} m / GRID`;
  $('event-map-scale').textContent = $('map-scale').textContent;
  drawEventMap();
}

function editMap(apply) {
  const before = course && $('app').dataset.screen === 'editor' && !multiplayer
    ? structuredClone(course) : null;
  apply();
  if (before) mapHistory.record(before, course);
}

function generate(recordHistory = true) {
  const settings = {
    seed: Math.floor(Math.random() * 4294967296),
    size: Number($('size').value), hills: Number($('hills').value), forest: Number($('forest').value),
    controls: Number($('controls').value), duration: Number($('duration').value)
  };
  const apply = () => loadCourse(settings, false, null, null, null, null, course?.speedSettings, null, course?.positionMapPenalty);
  if (recordHistory === false) apply();
  else editMap(apply);
}

for (const field of SPEED_FIELDS) {
  const label = document.createElement('label');
  label.htmlFor = `speed-field-${field.key}`;
  label.textContent = field.label;
  const input = document.createElement('input');
  input.id = label.htmlFor;
  input.name = field.key;
  input.type = 'number';
  input.min = String(field.min);
  input.max = String(field.max);
  input.step = 'any';
  input.required = true;
  label.append(input);
  $('speed-fields').append(label);
}

function fillSpeedFields(settings) {
  for (const { key } of SPEED_FIELDS) $(`speed-field-${key}`).value = String(settings[key]);
  $('speed-error').textContent = '';
}

$('configure-speed').addEventListener('click', () => {
  fillSpeedFields(course.speedSettings);
  $('speed-dialog').showModal();
});
$('speed-defaults').addEventListener('click', () => fillSpeedFields(DEFAULT_SPEED_SETTINGS));
$('speed-cancel').addEventListener('click', () => $('speed-dialog').close());
$('speed-form').addEventListener('submit', event => {
  event.preventDefault();
  const settings = Object.fromEntries(SPEED_FIELDS.map(({ key }) => [key, Number($(`speed-field-${key}`).value)]));
  const error = speedSettingsError(settings);
  if (error) {
    $('speed-error').textContent = error;
    return;
  }
  if (multiplayer) {
    if (!multiplayer.id || !multiplayer.host || multiplayer.startAt) {
      $('speed-error').textContent = 'Only the host can change speed settings before the countdown.';
      return;
    }
    if (!multiplayer.connection.send({ type: 'edit_speed_settings', speedSettings: settings })) {
      $('speed-error').textContent = 'Unable to save speed settings: the connection is not open.';
      return;
    }
    multiplayer.speedUpdatePending = true;
  } else {
    editMap(() => { course.speedSettings = settings; });
  }
  $('speed-dialog').close();
  updateTrackEditor();
});

function loadCourse(settings, preserveRoute = false, tracks = null, layout = null, forestEdits = null, lakeLayout = null, speedSettings = null, contourEdits = null, positionMapPenalty = DEFAULT_POSITION_MAP_PENALTY) {
  course = createCourse(settings);
  course.positionMapPenalty = positionMapPenalty;
  $('position-map-penalty').value = String(positionMapPenalty);
  $('position-map-penalty-error').textContent = '';
  if (speedSettings) course.speedSettings = { ...speedSettings };
  if (tracks) course.tracks = tracks.map(track => track.map(({ x, z }) => ({ x, z })));
  if (layout) setControlLayout(layout);
  if (forestEdits) course.forestEdits = copyForestEdits(forestEdits);
  if (lakeLayout) applyLakeLayout(course, lakeLayout);
  if (contourEdits) course.contourEdits = prepareContourEdits(course, contourEdits);
  contourPaths = null;
  if (!preserveRoute) route = [];
  actualRoute = [];
  trailCtx.clearRect(0, 0, canvas.width, canvas.height);
  multiplayerResults = null;
  showActualRoute = true;
  $('toggle-actual-route').classList.add('hidden');
  $('toggle-actual-route').textContent = 'Hide actual route';
  $('toggle-actual-route').setAttribute('aria-pressed', 'true');
  $('actual-route-legend').classList.add('hidden');
  $('planned-route-legend').classList.remove('hidden');
  $('multiplayer-results').classList.add('hidden');
  player = { x: course.start.x, z: course.start.z + 7, yaw: 0, pitch: 0, stamina: 100, points: 0 };
  createTerrain();
  drawMap();
  updateCamera();
}

function updateCamera() {
  camera.position.set(player.x, terrainHeight(player.x, player.z) + 1.8, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
}

function spawnPosition(slot) {
  const angle = slot * Math.PI * 2 / 16;
  return { x: course.start.x + Math.sin(angle) * 5, z: course.start.z + Math.cos(angle) * 5 };
}

function addRemotePlayer(info) {
  if (remotePlayers.has(info.id) || info.id === multiplayer.id) return;
  const group = new THREE.Group();
  const clothing = new THREE.MeshStandardMaterial({ color: resultColors[info.slot % resultColors.length] });
  const skin = new THREE.MeshStandardMaterial({ color: 0xcaa88b });
  const trousers = new THREE.MeshStandardMaterial({ color: 0x303d39 });
  function part(geometry, material, x, y, z) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
  }
  part(new THREE.BoxGeometry(0.55, 0.7, 0.3), clothing, 0, 1.15, 0);
  part(new THREE.SphereGeometry(0.2, 10, 8), skin, 0, 1.7, 0);
  part(new THREE.BoxGeometry(0.17, 0.7, 0.2), clothing, -0.37, 1.13, 0);
  part(new THREE.BoxGeometry(0.17, 0.7, 0.2), clothing, 0.37, 1.13, 0);
  part(new THREE.BoxGeometry(0.22, 0.78, 0.24), trousers, -0.15, 0.39, 0);
  part(new THREE.BoxGeometry(0.22, 0.78, 0.24), trousers, 0.15, 0.39, 0);
  const label = document.createElement('canvas');
  label.width = 512; label.height = 96;
  const labelContext = label.getContext('2d');
  labelContext.fillStyle = 'rgba(32,53,40,.8)';
  labelContext.fillRect(0, 0, label.width, label.height);
  labelContext.fillStyle = '#fff';
  labelContext.font = 'bold 42px sans-serif';
  labelContext.textAlign = 'center';
  labelContext.textBaseline = 'middle';
  labelContext.fillText(info.name, 256, 48, 480);
  const texture = new THREE.CanvasTexture(label);
  texture.colorSpace = THREE.SRGBColorSpace;
  const name = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, toneMapped: false }));
  name.scale.set(1.5, 0.28, 1);
  name.position.y = 2.05;
  group.add(name);
  const position = info.position || spawnPosition(info.slot);
  group.position.set(position.x, terrainHeight(position.x, position.z), position.z);
  scene.add(group);
  remotePlayers.set(info.id, { group, target: { ...position }, yaw: info.yaw || 0 });
}

function removeRemotePlayer(id) {
  const remote = remotePlayers.get(id);
  if (!remote) return;
  scene.remove(remote.group);
  const materials = new Set();
  remote.group.traverse(object => {
    if (object.geometry) object.geometry.dispose();
    if (object.material) materials.add(object.material);
  });
  for (const material of materials) {
    if (material.map) material.map.dispose();
    material.dispose();
  }
  remotePlayers.delete(id);
}

function clearRemotePlayers() {
  for (const id of remotePlayers.keys()) removeRemotePlayer(id);
}

function updateRemotePlayers(delta) {
  for (const remote of remotePlayers.values()) {
    remote.group.position.x = THREE.MathUtils.lerp(remote.group.position.x, remote.target.x, Math.min(1, delta * 10));
    remote.group.position.z = THREE.MathUtils.lerp(remote.group.position.z, remote.target.z, Math.min(1, delta * 10));
    remote.group.position.y = terrainHeight(remote.group.position.x, remote.group.position.z);
    remote.group.rotation.y = remote.yaw;
  }
}

function showNetworkNotice(message) {
  $('network-status').textContent = message;
  $('network-notice').textContent = message;
  $('network-notice').classList.remove('hidden');
  clearTimeout(networkNoticeTimer);
  networkNoticeTimer = setTimeout(() => $('network-notice').classList.add('hidden'), 5000);
}

function updateTrackEditor(message = '') {
  const pending = !!(multiplayer?.trackUpdatePending || multiplayer?.controlUpdatePending || multiplayer?.forestUpdatePending || multiplayer?.lakeUpdatePending || multiplayer?.contourUpdatePending || multiplayer?.speedUpdatePending || loadingMapFile);
  const editing = editingTracks || editingControls || editingForest || editingLakes || editingContours;
  const allowed = state === 'planning' && (!multiplayer || (multiplayer.id && multiplayer.host && !multiplayer.startAt));
  $('configure-speed').disabled = !allowed || pending || editing;
  $('configure-speed').title = multiplayer && !multiplayer.host ? 'Only the host can configure speed settings.' : '';
  $('track-editor').classList.toggle('hidden', state !== 'planning' || !editing);
  $('tool-dialog-title').textContent = editingTracks ? 'Tracks' : editingControls ? 'Controls'
    : editingForest ? 'Forest' : editingLakes ? 'Lakes' : editingContours ? 'Contours' : 'Editing options';
  $('close-tool-dialog').disabled = pending;
  $('edit-tracks').disabled = !allowed || pending;
  $('edit-tracks').title = multiplayer && !multiplayer.host ? 'Only the host can edit tracks.' : '';
  $('edit-tracks').setAttribute('aria-pressed', String(editingTracks));
  $('track-tools').classList.toggle('hidden', !editingTracks);
  for (const id of ['size', 'hills', 'forest', 'controls', 'duration', 'position-map-penalty', 'regenerate', 'player-name']) {
    $(id).disabled = !!multiplayer || editing || loadingMapFile;
  }
  $('start').disabled = editing || loadingMapFile || !selectedMap;
  $('host-event').disabled = !!multiplayer || editing || loadingMapFile || !selectedMap;
  $('join-event').disabled = !!multiplayer || editing || loadingMapFile;
  $('ready').disabled = !multiplayer?.id || editing || pending;
  $('track-add').disabled = pending || !!draftTrack || movingTrackPoint >= 0 || insertingTrackPoint;
  $('track-insert').disabled = pending || selectedTrack < 0 || !!draftTrack || movingTrackPoint >= 0 || insertingTrackPoint;
  $('track-delete').disabled = pending || selectedTrack < 0 || !!draftTrack || movingTrackPoint >= 0 || insertingTrackPoint;
  $('track-finish').classList.toggle('hidden', !draftTrack);
  $('track-finish').disabled = pending || !draftTrack || draftTrack.length < 2;
  $('track-cancel').classList.toggle('hidden', !draftTrack && movingTrackPoint < 0 && !insertingTrackPoint);
  $('track-cancel').disabled = pending;
  if (state === 'planning') $('map-subtitle').textContent = editingTracks ? 'Edit terrain tracks on the map'
    : editingControls ? 'Edit controls on the map' : editingForest ? 'Edit forest areas on the map'
      : editingLakes ? 'Edit lakes on the map' : editingContours ? 'Move a contour on the map'
        : $('app').dataset.screen === 'editor' ? '' : 'Click the map to plot your route';
  $('track-instructions').textContent = message || (pending ? 'Saving tracks…'
    : draftTrack ? 'Click the map to add points, then select Finish track.'
      : movingTrackPoint >= 0 ? 'Click a new position for the selected point.'
        : insertingTrackPoint ? 'Click a position to insert a point into the selected track.'
          : selectedTrack >= 0 ? 'Click a point to move it, or select another track.'
            : 'Click a track to select it, or add a new track.');
  updateControlEditor();
  updateForestEditor();
  updateLakeEditor();
  updateContourEditor();
  updateMapStorage();
}

function updateMapStorage() {
  const disabled = state !== 'planning' || !!multiplayer || editingTracks || editingControls || editingForest || editingLakes || editingContours || loadingMapFile;
  $('back-menu').disabled = loadingMapFile;
  for (const id of ['map-name', 'save-server-map', 'download-map', 'import-map', 'map-file',
    'server-maps', 'choose-server-map', 'choose-file-map', 'editor-server-maps', 'editor-load-server-map',
    'open-load-map', 'open-save-map', 'open-options']) {
    $(id).disabled = disabled;
  }
  $('close-load-map').disabled = $('close-save-map').disabled = loadingMapFile;
}

function applySavedMap(data) {
  const saved = readMapData(data);
  if (route.length && !window.confirm('Loading this map will clear your planned route. Continue?')) return false;
  for (const id of ['size', 'hills', 'forest', 'controls', 'duration']) $(id).value = String(saved.settings[id]);
  loadCourse(saved.settings, false, saved.tracks, saved.layout, saved.forestEdits, saved.lakeLayout, saved.speedSettings, saved.contourEdits, saved.positionMapPenalty);
  mapHistory.clear();
  return true;
}

function mapStatus(message) {
  $('map-status').textContent = message;
  $('choice-status').textContent = message;
  $('load-status').textContent = message;
  $('editor-status').textContent = message;
}

async function refreshServerMaps() {
  serverMaps = [];
  const selects = [$('server-maps'), $('editor-server-maps')];
  for (const select of selects) select.replaceChildren(new Option('Loading server maps…', ''));
  try {
    const response = await fetch('/api/maps', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Server maps unavailable (${response.status}). Start the Rogainery server.`);
    const maps = await response.json();
    if (!Array.isArray(maps) || maps.some(entry => !entry || typeof entry.name !== 'string' || !entry.map)) {
      throw new Error('The server returned an invalid map list.');
    }
    serverMaps = maps;
    for (const select of selects) {
      select.replaceChildren(new Option(maps.length ? 'Select a server map' : 'No server maps', ''));
      maps.forEach(entry => select.add(new Option(entry.name, entry.name)));
    }
  } catch (error) {
    for (const select of selects) select.replaceChildren(new Option('Server maps unavailable', ''));
    throw error;
  }
}

function chooseMap(data, name) {
  if (!applySavedMap(data)) return;
  $('map-name').value = name;
  selectedMap = true;
  $('app').classList.add('map-selected');
  mapStatus(`Loaded "${name}".`);
  updateTrackEditor();
  if ($('load-map-dialog').open) $('load-map-dialog').close();
  if ($('app').dataset.screen === 'solo') showSoloPlanning();
}

function showSoloPlanning() {
  $('phase-label').textContent = 'COURSE PLANNING';
  $('mode-label').textContent = 'SOLO';
  $('sidebar-title').textContent = 'Plan your course';
  $('sidebar-description').textContent = 'Click the map to plot your route, then go to the start.';
  $('step-badge').textContent = '01 / 02';
}

function loadServerMap(selectId) {
  try {
    const entry = serverMaps.find(map => map.name === $(selectId).value);
    if (!entry) throw new Error('Select a server map first.');
    chooseMap(entry.map, entry.name);
  } catch (error) {
    mapStatus(`Unable to load map: ${error.message}`);
  }
}
$('choose-server-map').addEventListener('click', () => loadServerMap('server-maps'));
$('editor-load-server-map').addEventListener('click', () => loadServerMap('editor-server-maps'));
$('choose-file-map').addEventListener('click', () => $('map-file').click());
$('open-load-map').addEventListener('click', () => {
  mapStatus('');
  $('load-map-dialog').showModal();
  refreshServerMaps().catch(error => mapStatus(error.message));
});
$('open-save-map').addEventListener('click', () => {
  mapStatus('');
  $('save-map-dialog').showModal();
});
$('open-options').addEventListener('click', () => $('options-dialog').showModal());
for (const [button, dialog] of [['close-load-map', 'load-map-dialog'], ['close-save-map', 'save-map-dialog'], ['close-options', 'options-dialog']]) {
  $(button).addEventListener('click', () => $(dialog).close());
}
for (const id of ['load-map-dialog', 'save-map-dialog']) {
  $(id).addEventListener('cancel', event => { if (loadingMapFile) event.preventDefault(); });
}
$('save-server-map').addEventListener('click', async () => {
  const name = $('map-name').value.trim();
  if (!name) {
    mapStatus('Enter a name for this map.');
    return;
  }
  loadingMapFile = true;
  updateTrackEditor();
  try {
    const map = saveMapData(course);
    const save = overwrite => fetch('/api/maps', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, map, overwrite })
    });
    let response = await save(false);
    if (response.status === 409) {
      if (!window.confirm(`Replace the server map "${name}" for everyone?`)) return;
      response = await save(true);
    }
    if (!response.ok) throw new Error(await response.text());
    try {
      await refreshServerMaps();
      mapStatus(`Saved "${name}" on the server.`);
    } catch (error) {
      mapStatus(`Saved "${name}", but could not refresh server maps: ${error.message}`);
    }
  } catch (error) {
    mapStatus(`Unable to save server map: ${error.message}`);
  } finally {
    loadingMapFile = false;
    updateTrackEditor();
  }
});

$('download-map').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(saveMapData(course), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'rogainery-map.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  mapStatus('Map download started.');
});

$('import-map').addEventListener('click', () => $('map-file').click());
$('map-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  loadingMapFile = true;
  updateTrackEditor();
  try {
    if (file.size > 1024 * 1024) throw new Error('Map files must be no larger than 1 MB.');
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch (error) {
      throw new Error(`Cannot read map file: ${error.message}`);
    }
    if (state !== 'planning' || multiplayer || editingTracks || editingControls || editingForest || editingLakes || editingContours) {
      throw new Error('Return to solo planning before loading a map.');
    }
    chooseMap(data, file.name);
  } catch (error) {
    mapStatus(`Unable to load map: ${error.message}`);
  } finally {
    loadingMapFile = false;
    updateTrackEditor();
  }
});

function updateControlEditor(message = '') {
  const pending = !!(multiplayer?.trackUpdatePending || multiplayer?.controlUpdatePending || multiplayer?.forestUpdatePending || multiplayer?.lakeUpdatePending || multiplayer?.contourUpdatePending || multiplayer?.speedUpdatePending || loadingMapFile);
  const allowed = state === 'planning' && (!multiplayer || (multiplayer.id && multiplayer.host && !multiplayer.startAt));
  $('edit-controls').disabled = !allowed || pending;
  $('edit-controls').title = multiplayer && !multiplayer.host ? 'Only the host can edit controls.' : '';
  $('edit-controls').setAttribute('aria-pressed', String(editingControls));
  $('control-tools').classList.toggle('hidden', !editingControls);
  for (const id of ['control-add', 'control-move-start']) $(id).disabled = pending || !!controlEditAction;
  for (const id of ['control-move', 'control-renumber', 'control-delete']) {
    $(id).disabled = pending || !!controlEditAction || selectedControl < 0;
  }
  $('control-number').disabled = pending || !!controlEditAction;
  $('control-cancel').classList.toggle('hidden', !controlEditAction);
  $('control-cancel').disabled = pending;
  $('control-instructions').textContent = message || (pending ? 'Saving controls…'
    : controlEditAction === 'add' ? 'Click the map to place the new control.'
      : controlEditAction === 'move' ? 'Click the new position for the selected control.'
        : controlEditAction === 'start' ? 'Click the new start / finish position.'
          : selectedControl >= 0 ? 'Choose an action for the selected control.'
            : 'Click a control to select it, or add a new control.');
}

function updateForestEditor(message = '') {
  const pending = !!(multiplayer?.trackUpdatePending || multiplayer?.controlUpdatePending || multiplayer?.forestUpdatePending || multiplayer?.lakeUpdatePending || multiplayer?.contourUpdatePending || multiplayer?.speedUpdatePending || loadingMapFile);
  const allowed = state === 'planning' && (!multiplayer || (multiplayer.id && multiplayer.host && !multiplayer.startAt));
  $('edit-forest').disabled = !allowed || pending;
  $('edit-forest').title = multiplayer && !multiplayer.host ? 'Only the host can edit forests.' : '';
  $('edit-forest').setAttribute('aria-pressed', String(editingForest));
  $('forest-tools').classList.toggle('hidden', !editingForest);
  $('forest-cancel').classList.toggle('hidden', movingForestPoint < 0);
  $('forest-cancel').disabled = pending;
  $('forest-instructions').textContent = message || (pending ? 'Saving forest…'
    : movingForestPoint >= 0 ? 'Click the new position for the selected boundary point.'
      : selectedForest >= 0 ? 'Click a boundary point to move it, or click another forest area.'
        : 'Click a forest area to select it.');
}

function updateLakeEditor(message = '') {
  const pending = !!(multiplayer?.trackUpdatePending || multiplayer?.controlUpdatePending || multiplayer?.forestUpdatePending || multiplayer?.lakeUpdatePending || multiplayer?.contourUpdatePending || multiplayer?.speedUpdatePending || loadingMapFile);
  const allowed = state === 'planning' && (!multiplayer || (multiplayer.id && multiplayer.host && !multiplayer.startAt));
  const action = addingLake || movingLakePoint >= 0;
  $('edit-lakes').disabled = !allowed || pending;
  $('edit-lakes').title = multiplayer && !multiplayer.host ? 'Only the host can edit lakes.' : '';
  $('edit-lakes').setAttribute('aria-pressed', String(editingLakes));
  $('lake-tools').classList.toggle('hidden', !editingLakes);
  $('lake-add').disabled = pending || action || course.lakes.length >= MAX_LAKES;
  $('lake-delete').disabled = pending || action || selectedLake < 0;
  $('lake-cancel').classList.toggle('hidden', !action);
  $('lake-cancel').disabled = pending;
  $('lake-instructions').textContent = message || (pending ? 'Saving lakes…'
    : addingLake ? (lakeCenter ? 'Click the edge of the new lake.' : 'Click the centre of the new lake.')
      : movingLakePoint >= 0 ? 'Click the new position for the selected boundary point.'
        : selectedLake >= 0 ? 'Click a boundary point to move it, or select another lake.'
          : 'Click a lake to select it, or add a lake.');
}

function updateContourEditor(message = '') {
  const pending = !!(multiplayer?.trackUpdatePending || multiplayer?.controlUpdatePending || multiplayer?.forestUpdatePending || multiplayer?.lakeUpdatePending || multiplayer?.contourUpdatePending || multiplayer?.speedUpdatePending || loadingMapFile);
  const allowed = state === 'planning' && (!multiplayer || (multiplayer.id && multiplayer.host && !multiplayer.startAt));
  $('edit-contours').disabled = !allowed || pending;
  $('edit-contours').title = multiplayer && !multiplayer.host ? 'Only the host can edit contours.' : '';
  $('edit-contours').setAttribute('aria-pressed', String(editingContours));
  $('contour-tools').classList.toggle('hidden', !editingContours);
  $('contour-instructions').classList.toggle('hidden', !editingContours);
  $('contour-cancel').classList.toggle('hidden', !contourMove);
  $('contour-cancel').disabled = pending;
  $('contour-instructions').textContent = message || (pending ? 'Saving contour…'
    : contourMove ? `Click the new position for the ${contourMove.level} m contour point, 1–30 metres across the slope.`
      : selectedContour >= 0 ? 'Click a point to move it, or select another contour.'
        : 'Click a contour to select it.');
}

function closeContourEditor() {
  editingContours = false;
  selectedContour = -1;
  contourMove = null;
  updateTrackEditor();
  drawMap();
}

function replaceContourEdits(edits, prepared = prepareContourEdits(course, edits)) {
  const anchor = contourMove?.target && { ...contourMove.target, level: contourMove.level };
  course.contourEdits = prepared;
  selectedContour = -1;
  contourMove = null;
  contourPaths = null;
  createTerrain();
  updateCamera();
  drawMap();
  if (anchor && editingContours) {
    selectedContour = nearestContour(anchor, course.size * 24 / canvas.width, anchor.level)?.index ?? -1;
    drawMap();
  }
}

function commitContourEdits(edits, target) {
  let prepared;
  try {
    prepared = prepareContourEdits(course, edits);
  } catch (error) {
    if (!(error instanceof ContourEditError)) throw error;
    updateContourEditor(error.message);
    return false;
  }
  if (multiplayer) {
    if (!multiplayer.connection.send({ type: 'edit_contours', contourEdits: edits })) {
      updateContourEditor('Unable to save contour: the connection is not open.');
      return false;
    }
    multiplayer.contourUpdatePending = true;
    contourMove.target = target;
  } else {
    contourMove.target = target;
    editMap(() => replaceContourEdits(edits, prepared));
  }
  return true;
}

function closeLakeEditor() {
  editingLakes = false;
  selectedLake = -1;
  movingLakePoint = -1;
  addingLake = false;
  lakeCenter = null;
  updateTrackEditor();
  drawMap();
}

function replaceLakeLayout(layout) {
  applyLakeLayout(course, layout);
  contourPaths = null;
  createTerrain();
  updateCamera();
  drawMap();
}

function commitLakeLayout(layout) {
  const error = lakeLayoutError(course, layout);
  if (error) {
    updateLakeEditor(error);
    return false;
  }
  if (multiplayer) {
    if (!multiplayer.connection.send({ type: 'edit_lakes', lakeLayout: layout })) {
      updateLakeEditor('Unable to save lakes: the connection is not open.');
      return false;
    }
    multiplayer.lakeUpdatePending = true;
  } else editMap(() => replaceLakeLayout(layout));
  return true;
}

function closeForestEditor() {
  editingForest = false;
  selectedForest = -1;
  movingForestPoint = -1;
  updateTrackEditor();
  drawMap();
}

function copyForestEdits(edits) {
  return edits.map(boundary => boundary && boundary.map(({ x, z }) => ({ x, z })));
}

function replaceForestEdits(edits) {
  course.forestEdits = copyForestEdits(edits);
  createTerrain();
  updateCamera();
  drawMap();
}

function commitForestEdits(edits) {
  const error = forestValidationError(course, edits);
  if (error) {
    updateForestEditor(error);
    return false;
  }
  if (multiplayer) {
    if (!multiplayer.connection.send({ type: 'edit_forest', forestEdits: edits })) {
      updateForestEditor('Unable to save forest: the connection is not open.');
      return false;
    }
    multiplayer.forestUpdatePending = true;
  } else editMap(() => replaceForestEdits(edits));
  return true;
}

function closeControlEditor() {
  editingControls = false;
  selectedControl = -1;
  controlEditAction = null;
  updateTrackEditor();
  drawMap();
}

function controlLayout() {
  return {
    start: { ...course.start },
    controls: course.controls.map(({ x, z, number }) => ({ x, z, number }))
  };
}

function setControlLayout(layout) {
  course.start = { x: layout.start.x, z: layout.start.z };
  course.controls = layout.controls.map(({ x, z, number }) => ({ x, z, number, found: false }));
}

function replaceControlLayout(layout) {
  setControlLayout(layout);
  const position = multiplayer?.position || { x: course.start.x, z: course.start.z + 7 };
  player.x = position.x;
  player.z = position.z;
  createTerrain();
  updateCamera();
  drawMap();
}

function commitControlLayout(layout) {
  const error = controlLayoutError(course, layout.start, layout.controls);
  if (error) {
    updateControlEditor(error);
    return false;
  }
  if (multiplayer) {
    if (!multiplayer.connection.send({ type: 'edit_controls', ...layout })) {
      updateControlEditor('Unable to save controls: the connection is not open.');
      return false;
    }
    multiplayer.controlUpdatePending = true;
  } else editMap(() => replaceControlLayout(layout));
  return true;
}

function closeTrackEditor() {
  editingTracks = false;
  selectedTrack = -1;
  movingTrackPoint = -1;
  insertingTrackPoint = false;
  draftTrack = null;
  updateTrackEditor();
  drawMap();
}

function replaceTracks(tracks) {
  course.tracks = tracks.map(track => track.map(({ x, z }) => ({ x, z })));
  createTerrain();
  updateCamera();
  drawMap();
}

function commitTracks(tracks) {
  const error = trackValidationError(course, tracks);
  if (error) {
    updateTrackEditor(error);
    return false;
  }
  if (multiplayer) {
    if (!multiplayer.connection.send({ type: 'edit_tracks', tracks })) {
      updateTrackEditor('Unable to save tracks: the connection is not open.');
      return false;
    }
    multiplayer.trackUpdatePending = true;
  } else editMap(() => replaceTracks(tracks));
  return true;
}

function setLobbyControls(joined) {
  $('app').classList.toggle('lobby-open', joined);
  for (const id of ['size', 'hills', 'forest', 'controls', 'duration', 'position-map-penalty', 'regenerate', 'player-name']) $(id).disabled = joined;
  $('start').classList.toggle('hidden', joined);
  $('solo-note').classList.toggle('hidden', joined);
  $('multiplayer-actions').classList.toggle('hidden', joined);
  $('lobby').classList.toggle('hidden', !joined);
  $('ready').disabled = !multiplayer?.id;
  $('mode-label').textContent = joined ? 'MULTIPLAYER' : 'SOLO PROTOTYPE';
  updateTrackEditor();
}

function renderLobby(message) {
  multiplayer.players = message.players;
  const self = message.players.find(entry => entry.id === multiplayer.id);
  if (!self) return;
  multiplayer.ready = self.ready;
  $('ready').firstChild.textContent = self.ready ? 'NOT READY ' : "I'M READY ";
  $('lobby-count').textContent = `${message.players.length} / 16`;
  const list = $('lobby-players');
  list.replaceChildren();
  for (const entry of message.players) {
    const row = document.createElement('li');
    const name = document.createElement('span');
    const status = document.createElement('span');
    name.textContent = `${entry.name}${entry.id === multiplayer.id ? ' (you)' : ''}`;
    status.textContent = entry.ready ? 'Ready' : 'Planning';
    row.append(name, status);
    list.append(row);
  }
  if (message.phase === 'countdown') {
    if (multiplayer.startAt !== message.startAt) {
      multiplayer.countdownLimit = Math.ceil(Math.max(0, message.startAt - message.serverNow) / 1000);
    }
    multiplayer.startAt = message.startAt;
    if ($('speed-dialog').open) {
      $('speed-dialog').close();
      showNetworkNotice('The countdown started; speed settings were not changed.');
    }
    if (editingTracks) closeTrackEditor();
    else if (editingControls) closeControlEditor();
    else if (editingForest) closeForestEditor();
    else if (editingLakes) closeLakeEditor();
    else if (editingContours) closeContourEditor();
    else updateTrackEditor();
    updateCountdown();
  } else {
    multiplayer.startAt = null;
    $('start-countdown').classList.add('hidden');
    updateTrackEditor();
    $('network-status').textContent = message.players.length < 2
      ? 'Waiting for at least one more player to join.'
      : 'Plan your route privately, then mark yourself ready.';
  }
}

function updateCountdown() {
  if (multiplayer?.startAt && state === 'planning') {
    const seconds = Math.min(multiplayer.countdownLimit, Math.max(0, Math.ceil((multiplayer.startAt - multiplayer.connection.serverNow()) / 1000)));
    const status = `Everyone is ready. Starting in ${seconds} seconds.`;
    if ($('network-status').textContent !== status) $('network-status').textContent = status;
    if ($('countdown-seconds').textContent !== String(seconds)) $('countdown-seconds').textContent = String(seconds);
    $('start-countdown').classList.remove('hidden');
  }
}

function sendPosition() {
  if (multiplayer && state === 'active') {
    multiplayer.connection.send({ type: 'position', x: player.x, z: player.z, yaw: player.yaw });
    multiplayer.lastPosition = performance.now();
  }
}

function beginMultiplayer() {
  if (!multiplayer || !multiplayer.id || !multiplayer.startAt || state !== 'planning') return;
  $('start-countdown').classList.add('hidden');
  const startAt = multiplayer.startAt;
  player.x = multiplayer.position.x;
  player.z = multiplayer.position.z;
  updateCamera();
  for (const entry of multiplayer.players) addRemotePlayer(entry);
  goToStart(true);
  startEvent(startAt - multiplayer.connection.offset);
  sendPosition();
}

function startNetwork(type) {
  if (multiplayer) return;
  if (type === 'create' && !selectedMap) {
    showNetworkNotice('Choose a map before creating an event.');
    return;
  }
  const name = $('player-name').value.trim();
  if (!name || name.length > 24) {
    showNetworkNotice('Enter a player name of 1–24 characters.');
    return;
  }
  const initial = { type, name };
  if (type === 'create') {
    initial.settings = {
      seed: course.seed, size: course.size, hills: course.hills, forest: course.forest,
      controls: course.generatedControls, duration: course.duration
    };
    initial.tracks = course.tracks;
    initial.layout = controlLayout();
    initial.forestEdits = copyForestEdits(course.forestEdits);
    initial.lakeLayout = copyLakeLayout(course.lakeLayout);
    initial.contourEdits = copyContourEdits(course.contourEdits);
    initial.speedSettings = { ...course.speedSettings };
    initial.positionMapPenalty = course.positionMapPenalty;
  }
  const session = { id: null, players: [], ready: false, startAt: null, lastPosition: 0, actionPending: false, positionPenaltyPending: 0 };
  multiplayer = session;
  setLobbyControls(true);
  $('lobby-players').replaceChildren();
  $('lobby-count').textContent = '';
  $('network-status').textContent = 'Connecting to the multiplayer server…';
  session.connection = new MultiplayerConnection(initial, message => handleNetworkMessage(session, message), (intentional, reason) => {
    if (multiplayer !== session || intentional) return;
    $('start-countdown').classList.add('hidden');
    if ($('speed-dialog').open) $('speed-dialog').close();
    multiplayer = null;
    clearRemotePlayers();
    setLobbyControls(false);
    updateTrackEditor();
    const explanation = session.id
      ? `Disconnected from the event${reason ? `: ${reason}` : '.'} You cannot rejoin; an active player is marked DNF.`
      : 'Unable to connect. Open the multiplayer server address after starting it; see the hosting instructions.';
    if (isPlaying() || state === 'waiting-results') {
      leavePlayView();
      state = 'disconnected';
      if (confirmingQuit) hideModal();
      else $('modal-quit').classList.add('hidden');
      $('phase-label').textContent = 'DISCONNECTED';
      $('sidebar-title').textContent = 'Connection lost';
      $('event-copy').textContent = explanation;
      $('resume').textContent = 'PLAN ANOTHER COURSE ↗';
      $('resume').classList.remove('hidden');
      $('interaction').classList.add('hidden');
    } else if (document.fullscreenElement === $('app')) {
      document.exitFullscreen().catch(error => console.error('Unable to exit full screen:', error));
    }
    showNetworkNotice(explanation);
  });
}

function leaveNetwork() {
  if (!multiplayer) return;
  if ($('speed-dialog').open) $('speed-dialog').close();
  const session = multiplayer;
  $('start-countdown').classList.add('hidden');
  session.connection.send({ type: 'leave' });
  session.connection.close();
  multiplayer = null;
  clearRemotePlayers();
  setLobbyControls(false);
  updateTrackEditor();
}

function handleNetworkMessage(session, message) {
  if (multiplayer !== session) return;
  if (message.type === 'joined') {
    session.id = message.id;
    session.host = message.host;
    session.position = message.position;
    const preserveRoute = course.seed === message.settings.seed && course.size === message.settings.size &&
      course.hills === message.settings.hills && course.forest === message.settings.forest &&
      course.generatedControls === message.settings.controls && course.duration === message.settings.duration;
    for (const id of ['size', 'hills', 'forest', 'controls', 'duration']) $(id).value = String(message.settings[id]);
    loadCourse(message.settings, preserveRoute, message.tracks, message.layout, message.forestEdits, message.lakeLayout, message.speedSettings, message.contourEdits, message.positionMapPenalty);
    setLobbyControls(true);
    $('network-status').textContent = 'Connected. Plan your route privately.';
  } else if (message.type === 'clock') {
    updateCountdown();
  } else if (message.type === 'lobby') {
    renderLobby(message);
  } else if (message.type === 'contours_updated') {
    session.contourUpdatePending = false;
    replaceContourEdits(message.contourEdits);
    updateTrackEditor();
    if (editingContours) updateContourEditor('Contour moved. Select another point or contour.');
  } else if (message.type === 'speed_settings_updated') {
    session.speedUpdatePending = false;
    course.speedSettings = { ...message.speedSettings };
    updateTrackEditor();
  } else if (message.type === 'tracks_updated') {
    session.trackUpdatePending = false;
    replaceTracks(message.tracks);
    updateTrackEditor();
  } else if (message.type === 'forest_updated') {
    session.forestUpdatePending = false;
    replaceForestEdits(message.forestEdits);
    updateTrackEditor();
  } else if (message.type === 'lakes_updated') {
    session.lakeUpdatePending = false;
    replaceLakeLayout(message.lakeLayout);
    updateTrackEditor();
  } else if (message.type === 'controls_updated') {
    session.controlUpdatePending = false;
    const self = message.positions.find(entry => entry.id === session.id);
    if (!self) {
      showNetworkNotice('The server did not provide your updated start position.');
      session.connection.socket.close(4002, 'Missing start position');
      return;
    }
    session.position = self.position;
    replaceControlLayout(message.layout);
    updateTrackEditor();
  } else if (message.type === 'started') {
    session.startAt = message.startAt;
    beginMultiplayer();
    for (const entry of message.players) {
      const remote = remotePlayers.get(entry.id);
      if (remote) {
        remote.target = entry.position;
        remote.yaw = entry.yaw;
      }
    }
  } else if (message.type === 'position') {
    const remote = remotePlayers.get(message.id);
    if (remote) {
      remote.target = message.position;
      remote.yaw = message.yaw;
    }
  } else if (message.type === 'correction') {
    player.x = message.position.x;
    player.z = message.position.z;
    if (state === 'active') recordActualPosition();
    updateCamera();
    if (aids.map && assistedMap) drawEventMap();
    showNetworkNotice('Position adjusted by the server.');
  } else if (message.type === 'punched') {
    session.actionPending = false;
    course.controls[message.index].found = true;
    player.points += message.points;
    $('event-copy').textContent = `Control ${message.number} punched! +${message.points} points.`;
    drawMap();
    updateHud();
  } else if (message.type === 'position_map_penalty') {
    session.positionPenaltyPending = Math.max(0, session.positionPenaltyPending - 1);
    positionMapPenaltySeconds = message.seconds + session.positionPenaltyPending * course.positionMapPenalty * 60;
  } else if (message.type === 'you_finished') {
    session.actionPending = false;
    waitForResults();
  } else if (message.type === 'player_status') {
    if (message.status === 'dnf') removeRemotePlayer(message.id);
    const entry = session.players.find(playerInfo => playerInfo.id === message.id);
    if (entry) entry.status = message.status;
    if (state === 'waiting-results') updateWaitingResults();
  } else if (message.type === 'results') {
    showMultiplayerResults(message.players);
    session.connection.close();
    multiplayer = null;
    clearRemotePlayers();
  } else if (message.type === 'room_closed') {
    leaveNetwork();
    showNetworkNotice(message.message);
    if (document.fullscreenElement === $('app')) {
      document.exitFullscreen().catch(error => console.error('Unable to exit full screen:', error));
    }
  } else if (message.type === 'error') {
    session.actionPending = false;
    session.trackUpdatePending = false;
    session.controlUpdatePending = false;
    session.forestUpdatePending = false;
    session.lakeUpdatePending = false;
    session.contourUpdatePending = false;
    session.speedUpdatePending = false;
    updateTrackEditor(message.message);
    if (editingControls) updateControlEditor(message.message);
    if (editingForest) updateForestEditor(message.message);
    if (editingLakes) updateLakeEditor(message.message);
    if (editingContours) updateContourEditor(message.message);
    showNetworkNotice(message.message);
    if (!session.id) leaveNetwork();
  }
}

function showModal(title, content, action = 'GOT IT', eyebrow = 'FIELD GUIDE') {
  confirmingQuit = false;
  $('modal-quit').classList.add('hidden');
  $('modal-title').textContent = title;
  $('modal-content').innerHTML = content;
  $('modal-action').firstChild.textContent = `${action} `;
  $('modal-eyebrow').textContent = eyebrow;
  $('modal').classList.remove('hidden');
}

function hideModal() {
  confirmingQuit = false;
  $('modal').classList.add('hidden');
}

function setAid(name, visible) {
  aids[name] = visible;
  $(`event-${name}`).classList.toggle('hidden', !visible);
}

function resetAids() {
  for (const name of Object.keys(aids)) setAid(name, false);
  assistedMap = false;
  $('event-map-title').textContent = 'COURSE MAP';
}

function updateFullscreenControls() {
  $('fullscreen-controls').classList.toggle('hidden', !isPlaying() || document.fullscreenElement === $('app'));
}

async function enterFullscreen(allowLobby = false) {
  try {
    if (!document.fullscreenEnabled || !$('app').requestFullscreen) throw new Error('Fullscreen is not available in this browser.');
    if (document.fullscreenElement !== $('app')) await $('app').requestFullscreen();
    if (!isPlaying() && !(allowLobby && multiplayer) && document.fullscreenElement === $('app')) await document.exitFullscreen();
    $('fullscreen-notice').classList.add('hidden');
  } catch (error) {
    console.error('Unable to enter full screen:', error);
    $('fullscreen-notice').textContent = 'Full screen unavailable; using the window.';
    $('fullscreen-notice').classList.remove('hidden');
  }
  updateFullscreenControls();
}

function goToStart(sharedStart = false) {
  state = 'waiting';
  positionMapPenaltySeconds = 0;
  updateTrackEditor();
  remaining = course.duration * 60;
  resetAids();
  $('app').classList.add('is-playing', 'event-view');
  $('event-settings').classList.remove('hidden');
  $('setup').classList.add('hidden');
  $('event-panel').classList.remove('hidden');
  $('play-hud').classList.remove('hidden');
  $('crosshair').classList.remove('hidden');
  $('phase-label').textContent = 'READY AT THE START';
  $('sidebar-title').textContent = 'Ready to go?';
  $('sidebar-description').textContent = 'Punch the start control when you are ready.';
  $('step-badge').textContent = '02 / 02';
  $('map-subtitle').textContent = 'North is up · your planned route is shown';
  $('clear-route').classList.add('hidden');
  $('world-hint').textContent = 'CLICK THE TERRAIN TO LOOK AROUND';
  $('event-copy').textContent = 'Press E near the START flag to begin the clock.';
  updateHud();
  updateFullscreenControls();
  if (!sharedStart) {
    enterFullscreen().then(() => {
      if (isPlaying() && $('modal').classList.contains('hidden')) requestLook();
    });
  }
}

function startEvent(sharedStartTime = Date.now()) {
  state = 'active';
  startTime = sharedStartTime;
  actualRoute = [];
  trailCtx.clearRect(0, 0, canvas.width, canvas.height);
  recordActualPosition();
  if (aids.map && assistedMap) drawEventMap();
  setStartFlagLabel('FINISH');
  $('phase-label').textContent = 'EVENT IN PROGRESS';
  $('sidebar-title').textContent = 'The course is yours';
  $('sidebar-description').textContent = 'Navigate, explore and find your way back.';
  $('event-copy').textContent = 'Find controls in any order. Return to the finish to complete your event.';
}

function requestLook() {
  const request = renderer.domElement.requestPointerLock();
  if (request) request.catch(error => {
    console.error('Unable to capture the mouse:', error);
    $('world-hint').textContent = '';
  });
}

function updateHud() {
  $('hud-time').textContent = formatTime(remaining);
  $('hud-time').classList.toggle('late', remaining < 0);
  const degrees = ((Math.round(-player.yaw * 180 / Math.PI) % 360) + 360) % 360;
  const cardinal = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8];
  $('hud-heading').textContent = `${cardinal} · ${String(degrees).padStart(3, '0')}°`;
  $('compass-dial').style.transform = `rotate(${player.yaw}rad)`;
  $('stamina-number').textContent = `${Math.round(player.stamina)}%`;
  $('stamina-bar').style.width = `${player.stamina}%`;
  $('control-count').textContent = `${course.controls.filter(c => c.found).length} / ${course.controls.length} CONTROLS`;
}

function interact() {
  if (state === 'waiting') {
    if (isAtStart()) startEvent();
    return;
  }
  if (state !== 'active') return;
  if (multiplayer) {
    if (multiplayer.actionPending) return;
    const index = nearbyControlIndex(course, player.x, player.z);
    if (index >= 0 || isAtStart()) {
      sendPosition();
      multiplayer.actionPending = true;
      multiplayer.connection.send(index >= 0 ? { type: 'punch', index } : { type: 'finish' });
    }
    return;
  }
  const punched = punchControl(course, player.x, player.z);
  if (punched) {
    player.points += punched.points;
    $('event-copy').textContent = `Control ${punched.number} punched! +${punched.points} points.`;
    drawMap();
    updateHud();
  } else if (isAtStart()) {
    finishEvent();
  }
}

function leavePlayView() {
  keys.clear();
  stopDragging();
  if (document.pointerLockElement) document.exitPointerLock();
  resetAids();
  $('app').classList.remove('is-playing');
  $('event-settings').classList.add('hidden');
  $('play-hud').classList.add('hidden');
  $('crosshair').classList.add('hidden');
  updateFullscreenControls();
  if (document.fullscreenElement === $('app')) {
    document.exitFullscreen().catch(error => {
      console.error('Unable to exit full screen:', error);
      $('event-copy').textContent = 'Unable to exit full screen; use your browser controls to leave it.';
    });
  }
  $('interaction').classList.add('hidden');
  $('track-indicator').classList.add('hidden');
  $('water-indicator').classList.add('hidden');
}

function finishEvent() {
  remaining = course.duration * 60 - (Date.now() - startTime) / 1000 - positionMapPenaltySeconds;
  state = 'finished';
  leavePlayView();
  const result = scoreResult(player.points, remaining);
  $('phase-label').textContent = 'EVENT FINISHED';
  $('sidebar-title').textContent = 'Adventure complete';
  $('sidebar-description').textContent = 'Every route tells a story.';
  $('replay-course').classList.remove('hidden');
  $('resume').textContent = 'PLAN ANOTHER COURSE ↗';
  $('event-copy').textContent = `Final score: ${result.total} points. Replay this map or plan another course to play again.`;
  $('map-subtitle').textContent = 'Review your planned and actual routes';
  $('toggle-actual-route').classList.remove('hidden');
  $('actual-route-legend').classList.remove('hidden');
  drawMap();
  updateHud();
  showModal('Welcome back.', `<p>You collected <strong>${result.points} points</strong> across ${course.controls.filter(c => c.found).length} controls.</p><div class="result-row"><span>Position map time penalty</span><strong>${formatTime(positionMapPenaltySeconds)}</strong></div><div class="result-row"><span>Late penalty</span><strong>−${result.penalty} points</strong></div><div class="result-row total"><span>Final score</span><strong>${result.total} points</strong></div><p>Time ${remaining < 0 ? 'over' : 'remaining'}: ${formatTime(Math.abs(remaining))}</p>`, 'VIEW COURSE', 'EVENT COMPLETE');
}

function updateWaitingResults() {
  const pending = multiplayer.players.filter(entry => entry.status !== 'finished' && entry.status !== 'dnf').length;
  $('event-copy').textContent = `You have finished. Waiting for ${pending} other ${pending === 1 ? 'player' : 'players'} to finish or disconnect. Results and routes will appear when everyone is done.`;
}

function waitForResults() {
  state = 'waiting-results';
  const self = multiplayer.players.find(entry => entry.id === multiplayer.id);
  if (self) self.status = 'finished';
  leavePlayView();
  $('phase-label').textContent = 'WAITING FOR RESULTS';
  $('sidebar-title').textContent = 'Waiting for the field';
  $('sidebar-description').textContent = 'Results are shown when everyone has finished.';
  $('map-subtitle').textContent = 'Your planned route remains private';
  $('resume').classList.add('hidden');
  updateWaitingResults();
  if (confirmingQuit) showQuitConfirmation();
}

function showMultiplayerResults(players) {
  if (confirmingQuit) hideModal();
  else $('modal-quit').classList.add('hidden');
  state = 'finished';
  multiplayerResults = [...players].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'finished' ? -1 : 1;
    return a.status === 'finished' ? b.result.total - a.result.total || a.result.elapsed - b.result.elapsed : 0;
  });
  $('phase-label').textContent = 'EVENT FINISHED';
  $('sidebar-title').textContent = 'Event results';
  $('sidebar-description').textContent = 'Everyone has finished or is DNF.';
  $('event-copy').textContent = 'Actual routes are shown in the colours below. Planned routes are private.';
  $('map-subtitle').textContent = 'Review the actual routes';
  $('planned-route-legend').classList.add('hidden');
  $('actual-route-legend').classList.add('hidden');
  $('toggle-actual-route').classList.remove('hidden');
  $('toggle-actual-route').textContent = 'Hide actual routes';
  $('replay-course').classList.remove('hidden');
  $('resume').classList.remove('hidden');
  $('resume').textContent = 'PLAN ANOTHER COURSE ↗';
  const list = $('multiplayer-results');
  list.replaceChildren();
  multiplayerResults.forEach((result, index) => {
    const row = document.createElement('div');
    row.className = 'multiplayer-result';
    row.style.borderLeft = `4px solid ${resultColors[index]}`;
    row.style.paddingLeft = '8px';
    const name = document.createElement('span');
    const score = document.createElement('strong');
    name.textContent = result.name;
    score.textContent = result.status === 'dnf'
      ? 'DNF'
      : `${result.result.total} points · ${result.result.controls} controls · ${formatTime(result.result.elapsed)}${result.result.positionMapPenaltySeconds ? ` · ${formatTime(result.result.positionMapPenaltySeconds)} position map penalty` : ''}${result.result.penalty ? ` · −${result.result.penalty} late` : ''}`;
    row.append(name, score);
    list.append(row);
  });
  list.classList.remove('hidden');
  drawMap();
}

function updatePlayer(delta) {
  const forward = Number(dragging || keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
  const sideways = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
  const length = Math.hypot(forward, sideways);
  const moving = length > 0;
  const running = moving && (keys.has('ShiftLeft') || keys.has('ShiftRight')) && player.stamina > 0;
  if (moving) {
    const dx = (-Math.sin(player.yaw) * forward + Math.cos(player.yaw) * sideways) / length;
    const dz = (-Math.cos(player.yaw) * forward - Math.sin(player.yaw) * sideways) / length;
    const height = terrainHeight(player.x, player.z);
    const slope = (terrainHeight(player.x + dx * 2, player.z + dz * 2) - height) / 2;
    const water = waterState(course, player.x, player.z);
    const speed = movementSpeed({ running, stamina: player.stamina, forest: inForest(course, player.x, player.z), track: onTrack(course, player.x, player.z), water: water !== 'land', swimming: water === 'swimming', slope, multiplier: course.speedSettings.fastest, speedSettings: course.speedSettings, ...aids, assistedMap });
    const limit = course.size / 2 - 2;
    const next = {
      x: THREE.MathUtils.clamp(player.x + dx * speed * delta, -limit, limit),
      z: THREE.MathUtils.clamp(player.z + dz * speed * delta, -limit, limit)
    };
    for (const point of moveAroundTrunks(player, next, treeTrunks)) {
      if (crossesCliff(course, player, point)) break;
      player.x = point.x;
      player.z = point.z;
      if (state === 'active') recordActualPosition();
    }
    if (aids.map && assistedMap) drawEventMap();
  }
  player.stamina = THREE.MathUtils.clamp(player.stamina + (running ? -8 : moving ? 2 : 5) * delta, 0, 100);
  updateCamera();
  const water = waterState(course, player.x, player.z);
  $('track-indicator').classList.toggle('hidden', water !== 'land' || !onTrack(course, player.x, player.z));
  $('track-indicator').textContent = course.speedSettings.track > 100 ? 'ON TRACK · FASTER' : 'ON TRACK';
  $('water-indicator').classList.toggle('hidden', water === 'land');
  const waterSlower = course.speedSettings.wading < 100 || (water === 'swimming' && course.speedSettings.swimming < 100);
  $('water-indicator').textContent = `${water === 'swimming' ? 'SWIMMING' : 'WADING'}${waterSlower ? ' · SLOWER' : ''}`;
  const nearbyIndex = state === 'active' ? nearbyControlIndex(course, player.x, player.z) : -1;
  markers.forEach((marker, index) => marker.flag.material.color.setHex(index === nearbyIndex ? 0x80ff98 : 0xffffff));
  const atStart = isAtStart();
  startMarker.flag.material.color.setHex(atStart ? 0x80ff98 : 0xffffff);
  const interaction = $('interaction');
  interaction.classList.toggle('hidden', nearbyIndex < 0 && !atStart);
  if (nearbyIndex >= 0) {
    const control = course.controls[nearbyIndex];
    interaction.textContent = `E  PUNCH CONTROL ${control.number} · ${controlPoints(control.number)} POINTS`;
  }
  else if (atStart) interaction.textContent = state === 'waiting' ? 'E  PUNCH START TO BEGIN' : 'E  FINISH AT THE HASH HOUSE';
}

function animate(now) {
  const delta = Math.min((now - previousTime) / 1000, 0.1);
  previousTime = now;
  if (isPlaying()) {
    if (state === 'active') {
      const elapsed = multiplayer ? multiplayer.connection.serverNow() - multiplayer.startAt : Date.now() - startTime;
      remaining = course.duration * 60 - elapsed / 1000 - positionMapPenaltySeconds;
    }
    updatePlayer(delta);
    if (multiplayer && state === 'active' && now - multiplayer.lastPosition >= 100) sendPosition();
    updateHud();
  }
  if (multiplayer?.startAt && state === 'planning') updateCountdown();
  if (remotePlayers.size) updateRemotePlayers(delta);
  if (isPlaying()) renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

function trackSegmentDistance(point, start, end) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.z - start.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(point.x - start.x - t * dx, point.z - start.z - t * dz);
}

function nearestTrackSegment(point, tracks) {
  let nearest = null;
  tracks.forEach((track, trackIndex) => {
    for (let i = 1; i < track.length; i++) {
      const distance = trackSegmentDistance(point, track[i - 1], track[i]);
      if (!nearest || distance < nearest.distance) nearest = { trackIndex, pointIndex: i, distance };
    }
  });
  return nearest;
}

function copyTracks() {
  return course.tracks.map(track => track.map(point => ({ ...point })));
}

function contourHandles(index) {
  return contourHandlePoints(contourPaths[index], 8)
    .map(point => ({ x: (point.x / 180 - 0.5) * course.size, z: (point.y / 180 - 0.5) * course.size }))
    .filter(point => !inLake(course, point.x, point.z));
}

function nearestContour(point, limit, level = null) {
  let nearest = null;
  contourPaths.forEach((contour, index) => {
    if (level !== null && contour.level !== level) return;
    const segments = contour.closed ? contour.points.length : contour.points.length - 1;
    for (let i = 0; i < segments; i++) {
      const a = contour.points[i], b = contour.points[(i + 1) % contour.points.length];
      const start = { x: (a.x / 180 - 0.5) * course.size, z: (a.y / 180 - 0.5) * course.size };
      const end = { x: (b.x / 180 - 0.5) * course.size, z: (b.y / 180 - 0.5) * course.size };
      const dx = end.x - start.x, dz = end.z - start.z;
      const length = dx * dx + dz * dz;
      if (!length) continue;
      const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.z - start.z) * dz) / length));
      const source = { x: start.x + t * dx, z: start.z + t * dz };
      const distance = Math.hypot(source.x - point.x, source.z - point.z);
      if (distance < limit && !inLake(course, source.x, source.z)) {
        limit = distance;
        nearest = { index, distance };
      }
    }
  });
  return nearest;
}

canvas.addEventListener('click', event => {
  if (state !== 'planning') return;
  const rect = canvas.getBoundingClientRect();
  if (editingContours) {
    if (multiplayer?.contourUpdatePending) return;
    let moved = false;
    const point = {
      x: ((event.clientX - rect.left) / rect.width - 0.5) * course.size,
      z: ((event.clientY - rect.top) / rect.height - 0.5) * course.size
    };
    if (contourMove) {
      const edits = copyContourEdits(course.contourEdits);
      edits.push({ level: contourMove.level, source: contourMove.source, target: point });
      if (!commitContourEdits(edits, point)) return;
      moved = !multiplayer;
    } else {
      let closest = 14 * course.size / rect.width;
      if (selectedContour >= 0) {
        contourHandles(selectedContour).forEach((source, handleIndex) => {
          const distance = Math.hypot(source.x - point.x, source.z - point.z);
          if (distance < closest) {
            closest = distance;
            contourMove = { level: contourPaths[selectedContour].level, source, handleIndex };
          }
        });
      }
      if (!contourMove) selectedContour = nearestContour(point, 12 * course.size / rect.width)?.index ?? -1;
    }
    updateTrackEditor();
    if (moved) updateContourEditor('Contour moved. Select another point or contour.');
    drawMap();
    return;
  }
  if (editingLakes) {
    if (multiplayer?.lakeUpdatePending) return;
    const point = {
      x: Math.round(((event.clientX - rect.left) / rect.width - 0.5) * course.size * 10) / 10,
      z: Math.round(((event.clientY - rect.top) / rect.height - 0.5) * course.size * 10) / 10
    };
    if (addingLake) {
      if (!lakeCenter) lakeCenter = point;
      else {
        const radius = Math.hypot(point.x - lakeCenter.x, point.z - lakeCenter.z);
        if (radius < 10) {
          updateLakeEditor('The lake radius must be at least 10 metres.');
          return;
        }
        const boundary = Array.from({ length: FOREST_BOUNDARY_POINTS }, (_, index) => {
          const angle = index * Math.PI * 2 / FOREST_BOUNDARY_POINTS;
          return { x: lakeCenter.x + Math.cos(angle) * radius, z: lakeCenter.z + Math.sin(angle) * radius };
        });
        const layout = copyLakeLayout(course.lakeLayout);
        layout.push({ source: null, center: { ...lakeCenter }, boundary });
        if (!commitLakeLayout(layout)) return;
        selectedLake = layout.length - 1;
        addingLake = false;
        lakeCenter = null;
      }
    } else if (movingLakePoint >= 0) {
      const layout = copyLakeLayout(course.lakeLayout);
      const boundary = lakeBoundary(course.lakes[selectedLake]).map(vertex => ({ ...vertex }));
      const original = boundary[movingLakePoint];
      const dx = point.x - original.x, dz = point.z - original.z;
      for (let offset = -3; offset <= 3; offset++) {
        const index = (movingLakePoint + offset + FOREST_BOUNDARY_POINTS) % FOREST_BOUNDARY_POINTS;
        const weight = (1 + Math.cos(Math.PI * offset / 4)) / 2;
        boundary[index].x += dx * weight;
        boundary[index].z += dz * weight;
      }
      layout[selectedLake].boundary = boundary;
      if (!commitLakeLayout(layout)) return;
      movingLakePoint = -1;
    } else {
      let closest = 14 * course.size / rect.width;
      if (selectedLake >= 0) {
        const boundary = lakeBoundary(course.lakes[selectedLake]);
        for (let i = 0; i < boundary.length; i += 4) {
          const distance = Math.hypot(point.x - boundary[i].x, point.z - boundary[i].z);
          if (distance <= closest) {
            closest = distance;
            movingLakePoint = i;
          }
        }
      }
      if (movingLakePoint < 0) {
        selectedLake = course.lakes.findIndex(lake => inLake({ lakes: [lake] }, point.x, point.z));
      }
    }
    updateTrackEditor();
    drawMap();
    return;
  }
  if (editingForest) {
    if (multiplayer?.forestUpdatePending) return;
    const point = {
      x: Math.round(((event.clientX - rect.left) / rect.width - 0.5) * course.size * 10) / 10,
      z: Math.round(((event.clientY - rect.top) / rect.height - 0.5) * course.size * 10) / 10
    };
    if (movingForestPoint >= 0) {
      const edits = copyForestEdits(course.forestEdits);
      const boundary = forestBoundary(course, selectedForest).map(vertex => ({ ...vertex }));
      const original = boundary[movingForestPoint];
      const dx = point.x - original.x;
      const dz = point.z - original.z;
      for (let offset = -3; offset <= 3; offset++) {
        const index = (movingForestPoint + offset + FOREST_BOUNDARY_POINTS) % FOREST_BOUNDARY_POINTS;
        const weight = (1 + Math.cos(Math.PI * offset / 4)) / 2;
        boundary[index].x += dx * weight;
        boundary[index].z += dz * weight;
      }
      edits[selectedForest] = boundary;
      if (!commitForestEdits(edits)) return;
      movingForestPoint = -1;
    } else {
      let closest = 14 * course.size / rect.width;
      if (selectedForest >= 0) {
        const boundary = forestBoundary(course, selectedForest);
        for (let i = 0; i < boundary.length; i += 4) {
          const distance = Math.hypot(point.x - boundary[i].x, point.z - boundary[i].z);
          if (distance <= closest) {
            closest = distance;
            movingForestPoint = i;
          }
        }
      }
      if (movingForestPoint < 0) {
        selectedForest = -1;
        course.groves.forEach((grove, index) => {
          const boundary = course.forestEdits[index];
          if (boundary ? insideForestBoundary(boundary, point.x, point.z) : inGrove(grove, point.x, point.z)) selectedForest = index;
        });
      }
    }
    updateTrackEditor();
    drawMap();
    return;
  }
  if (editingControls) {
    if (multiplayer?.controlUpdatePending) return;
    const point = {
      x: Math.round(((event.clientX - rect.left) / rect.width - 0.5) * course.size * 10) / 10,
      z: Math.round(((event.clientY - rect.top) / rect.height - 0.5) * course.size * 10) / 10
    };
    if (controlEditAction) {
      const layout = controlLayout();
      if (controlEditAction === 'start') layout.start = point;
      else if (controlEditAction === 'move') Object.assign(layout.controls[selectedControl], point);
      else layout.controls.push({ ...point, number: Number($('control-number').value) });
      if (!commitControlLayout(layout)) return;
      if (controlEditAction === 'add') selectedControl = layout.controls.length - 1;
      controlEditAction = null;
    } else {
      const tolerance = 14 * course.size / rect.width;
      let closestDistance = tolerance;
      selectedControl = -1;
      course.controls.forEach((control, index) => {
        const distance = Math.hypot(control.x - point.x, control.z - point.z);
        if (distance <= closestDistance) {
          selectedControl = index;
          closestDistance = distance;
        }
      });
      if (selectedControl >= 0) $('control-number').value = String(course.controls[selectedControl].number);
    }
    updateTrackEditor();
    drawMap();
    return;
  }
  if (editingTracks) {
    if (multiplayer?.trackUpdatePending) return;
    const point = {
      x: Math.round(((event.clientX - rect.left) / rect.width - 0.5) * course.size * 10) / 10,
      z: Math.round(((event.clientY - rect.top) / rect.height - 0.5) * course.size * 10) / 10
    };
    if (draftTrack) {
      draftTrack.push(point);
    } else if (movingTrackPoint >= 0 || insertingTrackPoint) {
      const tracks = copyTracks();
      if (insertingTrackPoint) {
        const segment = nearestTrackSegment(point, [tracks[selectedTrack]]);
        tracks[selectedTrack].splice(segment.pointIndex, 0, point);
      } else tracks[selectedTrack][movingTrackPoint] = point;
      if (!commitTracks(tracks)) return;
      movingTrackPoint = -1;
      insertingTrackPoint = false;
    } else {
      const tolerance = 12 * course.size / rect.width;
      const selected = course.tracks[selectedTrack];
      let closest = -1;
      let closestDistance = tolerance;
      selected?.forEach((vertex, index) => {
        const distance = Math.hypot(vertex.x - point.x, vertex.z - point.z);
        if (distance <= closestDistance) {
          closest = index;
          closestDistance = distance;
        }
      });
      if (closest >= 0) movingTrackPoint = closest;
      else {
        const nearest = nearestTrackSegment(point, course.tracks);
        selectedTrack = nearest && nearest.distance <= tolerance ? nearest.trackIndex : -1;
      }
    }
    updateTrackEditor();
    drawMap();
    return;
  }
  if ($('app').dataset.screen === 'editor') return;
  route.push({ x: (event.clientX - rect.left) / rect.width * canvas.width, y: (event.clientY - rect.top) / rect.height * canvas.height });
  drawMap();
});
function closeActiveEditor() {
  if (draftTrack?.length && !window.confirm('Discard the unfinished track?')) return false;
  if (editingTracks) closeTrackEditor();
  else if (editingControls) closeControlEditor();
  else if (editingForest) closeForestEditor();
  else if (editingLakes) closeLakeEditor();
  else if (editingContours) closeContourEditor();
  return true;
}

function undoMapEdit() {
  if (draftTrack) {
    if (draftTrack.length) draftTrack.pop();
    else draftTrack = null;
    updateTrackEditor();
    drawMap();
    return;
  }
  const previous = mapHistory.undo();
  if (!previous) {
    mapStatus('Nothing to undo.');
    return;
  }
  course = previous;
  selectedTrack = movingTrackPoint = selectedControl = selectedForest = movingForestPoint =
    selectedLake = movingLakePoint = selectedContour = -1;
  insertingTrackPoint = false;
  controlEditAction = null;
  addingLake = false;
  lakeCenter = null;
  contourMove = null;
  contourPaths = null;
  for (const [id, value] of Object.entries({
    size: course.size, hills: course.hills, forest: course.forest,
    controls: course.generatedControls, duration: course.duration, 'position-map-penalty': course.positionMapPenalty
  })) $(id).value = String(value);
  $('position-map-penalty-error').textContent = '';
  player.x = course.start.x;
  player.z = course.start.z + 7;
  createTerrain();
  updateCamera();
  updateTrackEditor();
  drawMap();
  mapStatus('Undid the last map change.');
}

document.addEventListener('keydown', event => {
  if (event.code !== 'KeyZ' || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      event.repeat || event.defaultPrevented || state !== 'planning' || multiplayer ||
      $('app').dataset.screen !== 'editor' || loadingMapFile ||
      !$('modal').classList.contains('hidden') || document.querySelector('dialog[open]:not(#options-dialog)') ||
      event.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
  event.preventDefault();
  undoMapEdit();
});

const toolDialog = $('track-editor');
const toolDragHandle = $('tool-drag-handle');
let toolDrag = null;

function moveToolDialog(left, top) {
  const rect = toolDialog.getBoundingClientRect();
  const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
  const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
  toolDialog.style.left = `${Math.max(8, Math.min(maxLeft, left))}px`;
  toolDialog.style.top = `${Math.max(8, Math.min(maxTop, top))}px`;
  toolDialog.style.right = 'auto';
}

toolDragHandle.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  const rect = toolDialog.getBoundingClientRect();
  toolDrag = { pointerId: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
  toolDragHandle.setPointerCapture(event.pointerId);
  event.preventDefault();
});
toolDragHandle.addEventListener('pointermove', event => {
  if (toolDrag?.pointerId === event.pointerId) moveToolDialog(event.clientX - toolDrag.x, event.clientY - toolDrag.y);
});
toolDragHandle.addEventListener('pointerup', event => {
  if (toolDrag?.pointerId === event.pointerId) toolDrag = null;
});
toolDragHandle.addEventListener('lostpointercapture', () => { toolDrag = null; });
toolDragHandle.addEventListener('keydown', event => {
  const offsets = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] };
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  const rect = toolDialog.getBoundingClientRect();
  moveToolDialog(rect.left + offset[0], rect.top + offset[1]);
});
new ResizeObserver(() => {
  if (!toolDialog.classList.contains('hidden') && toolDialog.style.left) {
    const rect = toolDialog.getBoundingClientRect();
    moveToolDialog(rect.left, rect.top);
  }
}).observe(toolDialog);
window.addEventListener('resize', () => {
  if (!toolDialog.classList.contains('hidden') && toolDialog.style.left) {
    const rect = toolDialog.getBoundingClientRect();
    moveToolDialog(rect.left, rect.top);
  }
});
$('close-tool-dialog').addEventListener('click', () => {
  const active = $('map-toolbar').querySelector('[aria-pressed="true"]');
  if (closeActiveEditor()) active?.focus();
});

$('map-toolbar').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const buttons = Array.from($('map-toolbar').querySelectorAll('button:not(:disabled)'));
  const index = buttons.indexOf(document.activeElement);
  if (index < 0 || !buttons.length) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
  buttons[next].focus();
});

$('edit-contours').addEventListener('click', () => {
  const active = editingContours;
  if (!closeActiveEditor() || active) return;
  if (multiplayer?.ready) multiplayer.connection.send({ type: 'ready', ready: false });
  editingContours = true;
  updateTrackEditor();
  drawMap();
});
$('contour-cancel').addEventListener('click', () => {
  contourMove = null;
  updateTrackEditor();
  drawMap();
});
$('edit-lakes').addEventListener('click', () => {
  const active = editingLakes;
  if (!closeActiveEditor() || active) return;
  if (multiplayer?.ready) multiplayer.connection.send({ type: 'ready', ready: false });
  editingLakes = true;
  updateTrackEditor();
  drawMap();
});
$('lake-add').addEventListener('click', () => {
  addingLake = true;
  lakeCenter = null;
  selectedLake = -1;
  updateTrackEditor();
  drawMap();
});
$('lake-delete').addEventListener('click', () => {
  const layout = copyLakeLayout(course.lakeLayout);
  layout.splice(selectedLake, 1);
  if (!commitLakeLayout(layout)) return;
  selectedLake = -1;
  updateTrackEditor();
  drawMap();
});
$('lake-cancel').addEventListener('click', () => {
  addingLake = false;
  lakeCenter = null;
  movingLakePoint = -1;
  updateTrackEditor();
  drawMap();
});
$('edit-forest').addEventListener('click', () => {
  const active = editingForest;
  if (!closeActiveEditor() || active) return;
  if (multiplayer?.ready) multiplayer.connection.send({ type: 'ready', ready: false });
  editingForest = true;
  updateTrackEditor();
  drawMap();
});
$('forest-cancel').addEventListener('click', () => {
  movingForestPoint = -1;
  updateTrackEditor();
  drawMap();
});
$('edit-controls').addEventListener('click', () => {
  const active = editingControls;
  if (!closeActiveEditor() || active) return;
  if (multiplayer?.ready) multiplayer.connection.send({ type: 'ready', ready: false });
  editingControls = true;
  const unused = Array.from({ length: 91 }, (_, index) => index + 20)
    .find(number => !course.controls.some(control => control.number === number));
  $('control-number').value = unused === undefined ? '' : String(unused);
  updateTrackEditor();
  drawMap();
});
$('control-add').addEventListener('click', () => {
  const number = Number($('control-number').value);
  if (!Number.isInteger(number) || number < 20 || number > 110 || course.controls.some(control => control.number === number)) {
    updateControlEditor('Choose an unused whole number from 20 to 110.');
    return;
  }
  controlEditAction = 'add';
  updateTrackEditor();
});
$('control-move').addEventListener('click', () => {
  controlEditAction = 'move';
  updateTrackEditor();
});
$('control-move-start').addEventListener('click', () => {
  controlEditAction = 'start';
  updateTrackEditor();
  drawMap();
});
$('control-renumber').addEventListener('click', () => {
  const layout = controlLayout();
  layout.controls[selectedControl].number = Number($('control-number').value);
  if (!commitControlLayout(layout)) return;
  updateTrackEditor();
  drawMap();
});
$('control-delete').addEventListener('click', () => {
  const layout = controlLayout();
  layout.controls.splice(selectedControl, 1);
  if (!commitControlLayout(layout)) return;
  selectedControl = -1;
  updateTrackEditor();
  drawMap();
});
$('control-cancel').addEventListener('click', () => {
  controlEditAction = null;
  updateTrackEditor();
  drawMap();
});
$('edit-tracks').addEventListener('click', () => {
  const active = editingTracks;
  if (!closeActiveEditor() || active) return;
  if (multiplayer?.ready) multiplayer.connection.send({ type: 'ready', ready: false });
  editingTracks = true;
  updateTrackEditor();
  drawMap();
});
$('track-add').addEventListener('click', () => {
  draftTrack = [];
  selectedTrack = -1;
  updateTrackEditor();
  drawMap();
});
$('track-insert').addEventListener('click', () => {
  insertingTrackPoint = true;
  updateTrackEditor();
});
$('track-delete').addEventListener('click', () => {
  const tracks = copyTracks();
  tracks.splice(selectedTrack, 1);
  if (!commitTracks(tracks)) return;
  selectedTrack = -1;
  updateTrackEditor();
  drawMap();
});
$('track-finish').addEventListener('click', () => {
  if (!draftTrack || draftTrack.length < 2) return;
  const tracks = copyTracks();
  tracks.push(draftTrack);
  if (!commitTracks(tracks)) return;
  selectedTrack = tracks.length - 1;
  draftTrack = null;
  updateTrackEditor();
  drawMap();
});
$('track-cancel').addEventListener('click', () => {
  draftTrack = null;
  movingTrackPoint = -1;
  insertingTrackPoint = false;
  updateTrackEditor();
  drawMap();
});
$('clear-route').addEventListener('click', () => { route = []; drawMap(); });
$('toggle-actual-route').addEventListener('click', () => {
  showActualRoute = !showActualRoute;
  $('toggle-actual-route').textContent = `${showActualRoute ? 'Hide' : 'Show'} actual ${multiplayerResults ? 'routes' : 'route'}`;
  $('toggle-actual-route').setAttribute('aria-pressed', String(showActualRoute));
  drawMap();
});
$('regenerate').addEventListener('click', generate);
for (const id of ['size', 'hills', 'forest', 'controls']) $(id).addEventListener('change', generate);
$('duration').addEventListener('change', () => {
  editMap(() => { course.duration = Number($('duration').value); });
});
$('position-map-penalty').addEventListener('change', event => {
  const input = event.target;
  const value = input.value === '' ? NaN : Number(input.value);
  if (!validPositionMapPenalty(value)) {
    $('position-map-penalty-error').textContent = 'Enter a whole number of minutes from 0 to 1440.';
    input.value = String(course.positionMapPenalty);
    return;
  }
  $('position-map-penalty-error').textContent = '';
  editMap(() => { course.positionMapPenalty = value; });
});
$('start').addEventListener('click', () => {
  if (state === 'planning' && selectedMap && !loadingMapFile && $('app').dataset.screen === 'solo') goToStart();
});
$('host-event').addEventListener('click', () => startNetwork('create'));
$('join-event').addEventListener('click', () => startNetwork('join'));
$('ready').addEventListener('click', () => {
  if (!multiplayer?.id) return;
  const ready = !multiplayer.ready;
  multiplayer.connection.send({ type: 'ready', ready });
  if (ready) enterFullscreen(true);
});
$('leave-event').addEventListener('click', () => {
  leaveNetwork();
  $('network-status').textContent = 'You left the event.';
  if (document.fullscreenElement === $('app')) {
    document.exitFullscreen().catch(error => console.error('Unable to exit full screen:', error));
  }
});
$('fullscreen-button').addEventListener('click', () => { enterFullscreen(); });
function returnToPlanning(replay = false) {
  const previousScreen = $('app').dataset.screen;
  leaveNetwork();
  setLobbyControls(false);
  $('network-status').textContent = 'To host or join, open the multiplayer server address.';
  state = 'planning';
  $('app').classList.remove('event-view');
  $('setup').classList.remove('hidden'); $('event-panel').classList.add('hidden'); $('play-hud').classList.add('hidden'); $('crosshair').classList.add('hidden');
  $('phase-label').textContent = 'COURSE PLANNING'; $('sidebar-title').textContent = 'Plan your course'; $('sidebar-description').textContent = 'The best route is the one you choose.';
  $('step-badge').textContent = '01 / 02'; $('map-subtitle').textContent = 'Click the map to plot your route'; $('clear-route').classList.remove('hidden');
  $('world-hint').textContent = 'YOUR ADVENTURE AWAITS'; $('resume').innerHTML = 'RETURN TO THE TERRAIN <span>↗</span>'; $('resume').classList.remove('hidden');
  $('replay-course').classList.add('hidden');
  if (replay) {
    loadCourse({
      seed: course.seed, size: course.size, hills: course.hills, forest: course.forest,
      controls: course.generatedControls, duration: course.duration
    }, false, course.tracks, controlLayout(), course.forestEdits, course.lakeLayout, course.speedSettings, copyContourEdits(course.contourEdits), course.positionMapPenalty);
  }
  updateTrackEditor();
  if (replay && previousScreen === 'multi') {
    selectedMap = true;
    $('app').classList.add('map-selected');
    updateTrackEditor();
  } else if (replay) {
    $('app').dataset.screen = 'solo';
    selectedMap = true;
    $('app').classList.add('map-selected');
    showSoloPlanning();
    updateTrackEditor();
  } else {
    openScreen('home');
  }
}

$('replay-course').addEventListener('click', () => {
  if (state === 'finished') returnToPlanning(true);
});
$('resume').addEventListener('click', () => {
  if (state === 'finished' || state === 'disconnected') returnToPlanning();
  else requestLook();
});
renderer.domElement.addEventListener('click', () => { if (isPlaying() && !document.pointerLockElement) requestLook(); });
renderer.domElement.addEventListener('mousedown', event => {
  if (isPlaying() && $('modal').classList.contains('hidden') && event.button === 0) {
    dragging = true;
    lastPointer = { x: event.clientX, y: event.clientY };
  }
});
function stopDragging() { dragging = false; lastPointer = null; }
document.addEventListener('mouseup', event => { if (event.button === 0) stopDragging(); });
document.addEventListener('mouseleave', () => { if (document.pointerLockElement !== renderer.domElement) stopDragging(); });
document.addEventListener('mousemove', event => {
  if (!isPlaying() || !$('modal').classList.contains('hidden')) return;
  const locked = document.pointerLockElement === renderer.domElement;
  if (dragging && !(event.buttons & 1)) stopDragging();
  if (!locked && (!dragging || !lastPointer)) return;
  const dx = locked ? event.movementX : event.clientX - lastPointer.x;
  const dy = locked ? event.movementY : event.clientY - lastPointer.y;
  lastPointer = { x: event.clientX, y: event.clientY };
  player.yaw -= dx * 0.002;
  player.pitch = THREE.MathUtils.clamp(player.pitch - dy * 0.002, -1.2, 1.2);
});
document.addEventListener('keydown', event => {
  if (!$('modal').classList.contains('hidden')) return;
  if (event.code === 'Escape' && canQuitGame()) {
    event.preventDefault();
    showHelp();
    return;
  }
  if (!isPlaying()) return;
  if (event.target instanceof HTMLSelectElement) return;
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'KeyE', 'KeyM', 'KeyC', 'KeyT'].includes(event.code)) event.preventDefault();
  if (!event.repeat && event.code === 'KeyM') {
    const openingPositionMap = !aids.map && event.shiftKey;
    if (openingPositionMap && state === 'active') {
      if (multiplayer) {
        if (multiplayer.actionPending) {
          showNetworkNotice('Wait for your previous action before opening the position map.');
          return;
        }
        if (!multiplayer.connection.send({ type: 'position_map_opened' })) {
          showNetworkNotice('Cannot open the position map: the connection is not open.');
          return;
        }
        multiplayer.positionPenaltyPending++;
      }
      const penalty = course.positionMapPenalty * 60;
      positionMapPenaltySeconds += penalty;
      remaining -= penalty;
      updateHud();
      if (penalty) showNetworkNotice(`Position map: ${formatTime(penalty)} time penalty.`);
    }
    assistedMap = openingPositionMap;
    setAid('map', !aids.map);
    $('event-map-title').textContent = assistedMap ? 'MAP WITH POSITION' : 'COURSE MAP';
    if (aids.map) drawEventMap();
  }
  if (!event.repeat && event.code === 'KeyC') setAid('compass', !aids.compass);
  if (!event.repeat && event.code === 'KeyT') setAid('time', !aids.time);
  if (event.code === 'KeyE' && !event.repeat) interact();
  keys.add(event.code);
});
document.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => { keys.clear(); stopDragging(); });
document.addEventListener('fullscreenchange', () => {
  const fullscreen = document.fullscreenElement === $('app');
  const exited = hadFullscreen && !fullscreen;
  hadFullscreen = fullscreen;
  updateFullscreenControls();
  if (exited && isPlaying() && $('modal').classList.contains('hidden')) showHelp();
});
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === renderer.domElement) {
    hadPointerLock = true;
  } else {
    keys.clear();
    stopDragging();
    if (hadPointerLock && isPlaying() && $('modal').classList.contains('hidden')) showHelp();
    hadPointerLock = false;
  }
});
function showHelp() {
  keys.clear();
  stopDragging();
  const startGuide = multiplayer
    ? 'Plan privately on the shared map. Once everyone is ready, the event starts automatically after a countdown.'
    : 'Press <strong>E</strong> near the START flag to begin the clock.';
  const speed = course.speedSettings;
  showModal('Find your own way', `<p>${startGuide} Visit controls in any order, then return to the FINISH flag.</p><p>Use <strong>WASD</strong> or <strong>arrow keys</strong> to move, or hold the <strong>left mouse button</strong> on the terrain to move forward. Use the mouse to look, hold <strong>Shift</strong> to run and press <strong>E</strong> to punch a nearby control or finish. Press <strong>Escape</strong> to open this guide. Forest, slopes, tracks and lakes affect speed; running drains stamina. You swim when over 5 m from shore.</p><p>Press <strong>M</strong> for the map, or <strong>Shift+M</strong> for a map showing your position and actual route. Either shortcut closes it. Each time you open the position map after the event starts, ${course.positionMapPenalty} minutes are deducted from your remaining time. The regular map reduces speed by ${speed.map}%, or ${speed.assistedMap}% with position. Press <strong>C</strong> for the compass and <strong>T</strong> for the time; they reduce speed by ${speed.compass}% and ${speed.watch}% respectively. Reductions add together. The clock keeps running while you use them or read this guide. The map is north up; contours represent 10 m of elevation. Blue areas are lakes, dashed brown lines mark tracks, and black ticked lines mark impassable cliffs: go around their ends. Control points are the number rounded down to the nearest 10. Flags turn green when close enough to punch. Late returns lose 10 points per minute or part minute.</p>`);
  $('modal-quit').textContent = 'QUIT GAME';
  $('modal-quit').classList.toggle('hidden', !canQuitGame());
  if (document.pointerLockElement === renderer.domElement) document.exitPointerLock();
}
$('help-button').addEventListener('click', showHelp);
$('close-modal').addEventListener('click', hideModal);
$('modal-action').addEventListener('click', hideModal);
function showQuitConfirmation() {
  const message = state === 'waiting-results'
    ? 'Your finished result remains available to other players, but you will leave before seeing the results.'
    : multiplayer
      ? 'You will be marked DNF and cannot rejoin this event.'
      : 'Your current course and progress will be discarded.';
  showModal('Quit the event?', `<p>${message} Return to the main menu?</p>`,
    state === 'waiting-results' ? 'KEEP WAITING' : 'KEEP PLAYING', 'CONFIRM QUIT');
  confirmingQuit = true;
  $('modal-quit').textContent = 'YES, QUIT';
  $('modal-quit').classList.remove('hidden');
}

$('modal-quit').addEventListener('click', () => {
  if (!canQuitGame()) {
    hideModal();
    return;
  }
  if (!confirmingQuit) {
    showQuitConfirmation();
    return;
  }
  if (multiplayer && state === 'active') sendPosition();
  state = 'planning';
  hideModal();
  leavePlayView();
  returnToPlanning();
});

function openScreen(screen) {
  mapHistory.clear();
  $('app').dataset.screen = screen;
  $('app').classList.remove('map-selected', 'event-view');
  selectedMap = false;
  mapStatus('');
  if (screen === 'home') {
    $('phase-label').textContent = 'MAIN MENU';
    $('mode-label').textContent = 'ROGAINERY';
    return;
  }
  if (screen === 'editor') generate(false);
  $('phase-label').textContent = screen === 'editor' ? 'CREATE MAP' : screen === 'solo' ? 'SINGLE USER' : 'MULTI USER';
  $('mode-label').textContent = screen === 'editor' ? 'MAP EDITOR' : screen === 'solo' ? 'SOLO' : 'MULTIPLAYER';
  $('sidebar-title').textContent = screen === 'editor' ? 'Create a map' : screen === 'solo' ? 'Choose your map' : 'Multiplayer event';
  $('sidebar-description').textContent = screen === 'editor' ? 'Generate, edit and save a map.' :
    screen === 'solo' ? 'Choose a map to plan your route.' : 'Choose a map to create an event, or join an existing event.';
  $('step-badge').textContent = '';
  if (screen !== 'editor') refreshServerMaps().catch(error => mapStatus(error.message));
  updateTrackEditor();
}

$('menu-create').addEventListener('click', () => openScreen('editor'));
$('menu-solo').addEventListener('click', () => openScreen('solo'));
$('menu-multi').addEventListener('click', () => openScreen('multi'));
$('back-menu').addEventListener('click', () => {
  if (multiplayer && !window.confirm('Leave this event and return to the main menu?')) return;
  if ($('app').dataset.screen === 'editor' && !window.confirm('Return to the main menu? Unsaved map changes will be lost.')) return;
  if (editingTracks) closeTrackEditor();
  if (editingControls) closeControlEditor();
  if (editingForest) closeForestEditor();
  if (editingLakes) closeLakeEditor();
  if (editingContours) closeContourEditor();
  returnToPlanning();
});

loadCourse({ seed: 1, size: 1200, hills: 1, forest: 1, controls: 10, duration: 15 });
$('home-map').getContext('2d').drawImage(canvas, 0, 0);
openScreen('home');
updateMapStorage();
resize();
requestAnimationFrame(animate);
