import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GROVE_EXTENT, elevation, inGrove, inLake, insideForestBoundary, onTrack, randomGenerator } from './course.js';

const TRUNK_RADIUS = 0.075;
const PLAYER_RADIUS = 0.35;

export function moveAroundTrunks(start, target, trunks) {
  let position = { x: start.x, z: start.z };
  let dx = target.x - position.x;
  let dz = target.z - position.z;
  const path = [];
  for (let iteration = 0; iteration < 4; iteration++) {
    const distanceSquared = dx * dx + dz * dz;
    if (distanceSquared < 1e-12) break;
    let hit = null;
    for (const trunk of trunks) {
      const x = position.x - trunk.x;
      const z = position.z - trunk.z;
      const radius = trunk.radius + PLAYER_RADIUS;
      const dot = x * dx + z * dz;
      if (dot >= 0) continue;
      const outside = x * x + z * z - radius * radius;
      let time = 0;
      if (outside > 0) {
        const discriminant = dot * dot - distanceSquared * outside;
        if (discriminant <= 0) continue;
        time = (-dot - Math.sqrt(discriminant)) / distanceSquared;
        if (time < 0 || time > 1) continue;
      }
      if (!hit || time < hit.time) hit = { trunk, time };
    }
    if (!hit) {
      position = { x: position.x + dx, z: position.z + dz };
      path.push(position);
      break;
    }
    const time = Math.max(0, hit.time - 0.001 / Math.sqrt(distanceSquared));
    position = { x: position.x + dx * time, z: position.z + dz * time };
    path.push(position);
    const nx = position.x - hit.trunk.x;
    const nz = position.z - hit.trunk.z;
    const normalLength = Math.hypot(nx, nz);
    if (normalLength < 1e-9) break;
    const normalX = nx / normalLength;
    const normalZ = nz / normalLength;
    dx *= 1 - time;
    dz *= 1 - time;
    const toward = Math.min(0, dx * normalX + dz * normalZ);
    dx -= toward * normalX;
    dz -= toward * normalZ;
  }
  return path;
}

function tintVertices(geometry, brightness) {
  const colors = [];
  for (let i = 0; i < geometry.attributes.position.count; i++) {
    colors.push(brightness, brightness, brightness);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

function broadleafCrown(seed) {
  const random = randomGenerator(seed);
  const parts = [];
  for (let i = 0; i < 7; i++) {
    const angle = i * Math.PI * 2 / 6 + random() * 0.3;
    const upper = i === 6;
    const foliage = new THREE.SphereGeometry(1, 8, 6);
    const positions = foliage.attributes.position;
    for (let j = 0; j < positions.count; j++) {
      const x = positions.getX(j);
      const y = positions.getY(j);
      const z = positions.getZ(j);
      const ripple = 1 + 0.09 * Math.sin(x * 9 + y * 7 + z * 8 + seed);
      positions.setXYZ(j, x * ripple, y * ripple, z * ripple);
    }
    foliage.computeVertexNormals();
    foliage.scale(0.17 + random() * 0.045, 0.17 + random() * 0.055, 0.17 + random() * 0.045);
    const distance = upper ? 0 : 0.12 + random() * 0.055;
    foliage.translate(Math.cos(angle) * distance, upper ? 0.91 : 0.68 + random() * 0.12, Math.sin(angle) * distance);
    tintVertices(foliage, 0.8 + random() * 0.2);
    parts.push(foliage);
  }
  return mergeParts(parts);
}

function coniferCrown(seed) {
  const random = randomGenerator(seed);
  const parts = [];
  for (let level = 0; level < 7; level++) {
    const height = 0.38 + level * 0.085;
    for (let i = 0; i < 5; i++) {
      const angle = i * Math.PI * 2 / 5 + level * 0.7 + random() * 0.3;
      const length = (0.30 - level * 0.032) * (0.85 + random() * 0.3);
      const direction = new THREE.Vector3(Math.cos(angle), -0.18 - random() * 0.15, Math.sin(angle)).normalize();
      const foliage = new THREE.ConeGeometry(0.075 - level * 0.006, length, 6);
      foliage.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction));
      foliage.translate(direction.x * length / 2, height + direction.y * length / 2, direction.z * length / 2);
      tintVertices(foliage, 0.74 + level * 0.025 + random() * 0.08);
      parts.push(foliage);
    }
  }
  const top = new THREE.ConeGeometry(0.065, 0.25, 7);
  top.translate(0, 0.98, 0);
  tintVertices(top, 0.94);
  parts.push(top);
  return mergeParts(parts);
}

function surfaceTexture(seed, bark = false) {
  const random = randomGenerator(seed);
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  const stripes = Array.from({ length: size }, () => random());
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const pattern = bark
        ? stripes[x] * 0.25 + 0.05 * Math.sin(y * 0.3 + x)
        : 0.12 * Math.sin(x * 0.32 + Math.sin(y * 0.19) * 2) * Math.sin(y * 0.27 + Math.cos(x * 0.18) * 2);
      const shade = Math.round(255 * THREE.MathUtils.clamp(0.74 + pattern + random() * 0.14, 0, 1));
      const offset = (y * size + x) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = shade;
      pixels[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function broadleafBranches() {
  const parts = [];
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    const from = new THREE.Vector3(0, 0.36 + i * 0.025, 0);
    const to = new THREE.Vector3(Math.cos(angle) * 0.19, 0.72 + (i % 2) * 0.06, Math.sin(angle) * 0.19);
    const direction = to.clone().sub(from);
    const branch = new THREE.CylinderGeometry(0.012, 0.028, direction.length(), 5);
    branch.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
    branch.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    parts.push(branch);
  }
  return mergeParts(parts);
}

export function createForest(course, heightAt = (x, z) => elevation(course, x, z)) {
  const random = randomGenerator(course.seed ^ 0x9e3779b9);
  const trees = [];
  function treeAt(x, z, treeRandom) {
    const type = Math.floor(treeRandom() * 4);
    return {
      x, z, type,
      height: (type < 2 ? 10 : 9) + treeRandom() * 9,
      width: 0.8 + treeRandom() * 0.45,
      rotation: treeRandom() * Math.PI * 2,
      color: type < 2
        ? new THREE.Color().setHSL(0.28 + treeRandom() * 0.045, 0.24 + treeRandom() * 0.12, 0.23 + treeRandom() * 0.09)
        : new THREE.Color().setHSL(0.23 + treeRandom() * 0.07, 0.25 + treeRandom() * 0.16, 0.27 + treeRandom() * 0.12)
    };
  }
  function isClear(x, z) {
    return Math.abs(x) <= course.size / 2 - 4 && Math.abs(z) <= course.size / 2 - 4 &&
      Math.hypot(x - course.start.x, z - course.start.z) >= 20 && !onTrack(course, x, z, 3) && !inLake(course, x, z);
  }
  for (const [index, grove] of course.groves.entries()) {
    const count = Math.round(grove.radius * 2.1);
    for (let i = 0; i < count; i++) {
      let x;
      let z;
      let placed = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const angle = random() * Math.PI * 2;
        const distance = Math.sqrt(random()) * grove.radius * GROVE_EXTENT;
        const localX = Math.cos(angle) * distance * grove.scaleX;
        const localZ = Math.sin(angle) * distance * grove.scaleZ;
        x = grove.x + localX * grove.cos - localZ * grove.sin;
        z = grove.z + localX * grove.sin + localZ * grove.cos;
        if (inGrove(grove, x, z)) {
          placed = true;
          break;
        }
      }
      if (!placed) throw new Error('Unable to place a tree inside its forest boundary.');
      if (!isClear(x, z)) continue;
      const tree = treeAt(x, z, random);
      if (!course.forestEdits?.[index] || insideForestBoundary(course.forestEdits[index], x, z)) trees.push(tree);
    }
  }

  for (const [index, boundary] of (course.forestEdits || []).entries()) {
    if (!boundary) continue;
    const grove = course.groves[index];
    const limit = course.size / 2 - 4;
    const minX = Math.max(-limit, Math.min(...boundary.map(point => point.x)));
    const maxX = Math.min(limit, Math.max(...boundary.map(point => point.x)));
    const minZ = Math.max(-limit, Math.min(...boundary.map(point => point.z)));
    const maxZ = Math.min(limit, Math.max(...boundary.map(point => point.z)));
    if (minX >= maxX || minZ >= maxZ) continue;
    const density = Math.round(grove.radius * 2.1) / (Math.PI * grove.radius ** 2 * grove.scaleX * grove.scaleZ * 1.02845);
    const count = Math.min(1000, Math.ceil((maxX - minX) * (maxZ - minZ) * density));
    const extraRandom = randomGenerator(course.seed ^ Math.imul(index + 1, 0x5bd1e995));
    for (let i = 0; i < count; i++) {
      const x = minX + extraRandom() * (maxX - minX);
      const z = minZ + extraRandom() * (maxZ - minZ);
      if (!insideForestBoundary(boundary, x, z) || inGrove(grove, x, z) || !isClear(x, z)) continue;
      trees.push(treeAt(x, z, extraRandom));
    }
  }

  const forest = new THREE.Group();
  const bark = () => new THREE.MeshStandardMaterial({ color: 0x625441, map: surfaceTexture(512, true), roughness: 1 });
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.045, TRUNK_RADIUS, 1, 7), bark(), trees.length);
  trunks.name = 'tree trunks';
  const variants = [coniferCrown(101), coniferCrown(202), broadleafCrown(303), broadleafCrown(404)];
  const crowns = variants.map((geometry, type) => {
    const count = trees.filter(tree => tree.type === type).length;
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color: 0xffffff, map: surfaceTexture(700 + type), vertexColors: true, roughness: 1 }), count);
    mesh.name = type < 2 ? 'conifer foliage' : 'broadleaf foliage';
    forest.add(mesh);
    return mesh;
  });
  const branches = new THREE.InstancedMesh(broadleafBranches(), bark(), trees.filter(tree => tree.type >= 2).length);
  branches.name = 'broadleaf branches';
  const dummy = new THREE.Object3D();
  const counts = [0, 0, 0, 0];
  let branchCount = 0;
  trees.forEach((tree, i) => {
    const y = heightAt(tree.x, tree.z);
    dummy.position.set(tree.x, y + tree.height * 0.4, tree.z);
    dummy.rotation.set(0, tree.rotation, 0);
    dummy.scale.set(tree.height, tree.height * 0.8, tree.height);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
    dummy.position.y = y;
    dummy.scale.set(tree.height * tree.width, tree.height, tree.height * tree.width);
    dummy.updateMatrix();
    const index = counts[tree.type]++;
    crowns[tree.type].setMatrixAt(index, dummy.matrix);
    crowns[tree.type].setColorAt(index, tree.color);
    if (tree.type >= 2) branches.setMatrixAt(branchCount++, dummy.matrix);
  });
  forest.userData.trunks = trees.map(tree => ({ x: tree.x, z: tree.z, radius: tree.height * TRUNK_RADIUS }));
  forest.add(trunks, branches);
  return forest;
}
