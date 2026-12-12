import test from 'node:test';
import assert from 'node:assert/strict';
import { FOREST_BOUNDARY_POINTS, controlLayoutError, createCourse, crossesCliff, forestBoundary, lakeLayoutError } from '../src/course.js';
import { GameServer } from './game.js';
import { DEFAULT_SPEED_SETTINGS } from '../src/speed-settings.js';

const settings = { seed: 12345, size: 800, hills: 1, forest: 1, controls: 6, duration: 5 };

function harness() {
  let time = 100000;
  let timer;
  const game = new GameServer({
    now: () => time,
    setTimer: callback => { timer = callback; return callback; },
    clearTimer: () => { timer = null; }
  });
  function peer() {
    const messages = [];
    return { player: null, messages, send: message => messages.push(structuredClone(message)) };
  }
  function advance(ms) {
    time += ms;
    if (timer) {
      const callback = timer;
      timer = null;
      callback();
    }
  }
  return { game, peer, advance, elapse: ms => { time += ms; } };
}

function connect(game, peer, name, create = false) {
  game.handle(peer, { type: create ? 'create' : 'join', name, settings, plannedRoute: 'PRIVATE-PLAN' });
}

function ready(game, ...peers) {
  for (const peer of peers) game.handle(peer, { type: 'ready', ready: true });
}

function moveTo(game, advance, peer, destination) {
  const initial = peer.player.position;
  const steps = Math.ceil(Math.hypot(destination.x - initial.x, destination.z - initial.z) / 20);
  for (let i = 1; i <= steps; i++) {
    advance(1000);
    game.handle(peer, {
      type: 'position',
      x: initial.x + (destination.x - initial.x) * i / steps,
      z: initial.z + (destination.z - initial.z) * i / steps,
      yaw: 0
    });
  }
  assert.ok(Math.hypot(peer.player.position.x - destination.x, peer.player.position.z - destination.z) < 0.01);
}

test('lobby validates input, cancels countdown and starts everyone at one time', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  const late = peer();
  game.handle(host, { type: 'create', name: 'Host', settings: { ...settings, size: 999 } });
  assert.match(host.messages.at(-1).message, /settings/i);
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  assert.deepEqual(guest.messages.find(message => message.type === 'joined').settings, settings);
  ready(game, host, guest);
  assert.equal(game.room.phase, 'countdown');
  const firstStart = game.room.startAt;
  for (const client of [host, guest]) {
    const countdown = client.messages.filter(message => message.type === 'lobby').at(-1);
    assert.equal(countdown.startAt - countdown.serverNow, 10000);
  }
  connect(game, late, 'Late');
  assert.match(late.messages.at(-1).message, /countdown/i);
  game.handle(guest, { type: 'ready', ready: false });
  assert.equal(game.room.phase, 'lobby');
  advance(6000);
  assert.equal(game.room.phase, 'lobby');
  ready(game, guest);
  assert.notEqual(game.room.startAt, firstStart);
  advance(9999);
  assert.equal(game.room.phase, 'countdown');
  const position = { ...host.player.position };
  game.handle(host, { type: 'position', x: position.x + 1, z: position.z, yaw: 0 });
  assert.deepEqual(host.player.position, position);
  assert.equal(host.messages.some(message => message.type === 'started'), false);
  advance(1);
  assert.equal(game.room.phase, 'active');
  const starts = [host, guest].map(client => client.messages.find(message => message.type === 'started').startAt);
  assert.deepEqual(starts, [game.room.startAt, game.room.startAt]);
  assert.ok(!JSON.stringify([host.messages, guest.messages]).includes('PRIVATE-PLAN'));
});

test('host speed settings synchronize, reset readiness and set the movement limit', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  const late = peer();
  const initial = { ...DEFAULT_SPEED_SETTINGS, walking: 3 };
  game.handle(host, { type: 'create', name: 'Host', settings, speedSettings: initial });
  connect(game, guest, 'Guest');
  assert.deepEqual(guest.messages.find(message => message.type === 'joined').speedSettings, initial);
  ready(game, host);
  const edited = { ...initial, running: 10, fastest: 8, track: 200 };
  game.handle(guest, { type: 'edit_speed_settings', speedSettings: edited });
  assert.match(guest.messages.at(-1).message, /only the host/i);
  game.handle(host, { type: 'edit_speed_settings', speedSettings: { ...edited, running: -1 } });
  assert.match(host.messages.at(-1).message, /running/i);
  game.handle(host, { type: 'edit_speed_settings', speedSettings: edited });
  assert.deepEqual(guest.messages.find(message => message.type === 'speed_settings_updated').speedSettings, edited);
  assert.ok(game.room.players.every(player => !player.ready));
  connect(game, late, 'Late');
  assert.deepEqual(late.messages.find(message => message.type === 'joined').speedSettings, edited);
  ready(game, host, guest, late);
  game.handle(host, { type: 'edit_speed_settings', speedSettings: initial });
  assert.match(host.messages.at(-1).message, /before the countdown/i);
  advance(10000);
  const start = { ...host.player.position };
  const next = [{ x: start.x + 60, z: start.z }, { x: start.x - 60, z: start.z }]
    .find(point => !crossesCliff(game.room.course, start, point));
  assert.ok(next);
  advance(1000);
  game.handle(host, { type: 'position', ...next, yaw: 0 });
  assert.deepEqual(host.player.position, next);
});

test('position map penalties are private, cumulative and included in final time and score', () => {
  const { game, peer, advance } = harness();
  const host = peer(), guest = peer();
  game.handle(host, { type: 'create', name: 'Host', settings, positionMapPenalty: 3 });
  connect(game, guest, 'Guest');
  assert.equal(guest.messages.find(message => message.type === 'joined').positionMapPenalty, 3);
  game.handle(host, { type: 'position_map_opened' });
  assert.match(host.messages.at(-1).message, /active event/i);
  ready(game, host, guest);
  advance(10000);
  host.player.points = guest.player.points = 100;
  game.handle(host, { type: 'position_map_opened' });
  game.handle(host, { type: 'position_map_opened' });
  assert.equal(host.messages.at(-1).seconds, 360);
  assert.equal(guest.messages.some(message => message.type === 'position_map_penalty'), false);
  advance(61000);
  game.handle(host, { type: 'finish' });
  game.handle(host, { type: 'position_map_opened' });
  assert.match(host.messages.at(-1).message, /active event/i);
  game.handle(guest, { type: 'finish' });
  const [hostResult, guestResult] = host.messages.find(message => message.type === 'results').players.map(player => player.result);
  assert.deepEqual(hostResult, { points: 100, penalty: 30, total: 70, elapsed: 421, positionMapPenaltySeconds: 360, controls: 0 });
  assert.deepEqual(guestResult, { points: 100, penalty: 0, total: 100, elapsed: 61, positionMapPenaltySeconds: 0, controls: 0 });
});

test('position map penalty defaults to two minutes and validates custom values', () => {
  const first = harness(), host = first.peer();
  connect(first.game, host, 'Host', true);
  assert.equal(first.game.room.course.positionMapPenalty, 2);
  for (const positionMapPenalty of [-1, 0.5, 1441, null, '2']) {
    const attempt = harness(), client = attempt.peer();
    attempt.game.handle(client, { type: 'create', name: 'Host', settings, positionMapPenalty });
    assert.match(client.messages.at(-1).message, /penalty/i);
    assert.equal(attempt.game.room, null);
  }
  const free = harness(), freeHost = free.peer(), guest = free.peer();
  free.game.handle(freeHost, { type: 'create', name: 'Host', settings, positionMapPenalty: 0 });
  connect(free.game, guest, 'Guest');
  ready(free.game, freeHost, guest);
  free.advance(10000);
  free.game.handle(freeHost, { type: 'position_map_opened' });
  assert.equal(freeHost.messages.at(-1).seconds, 0);
});

test('contour edits are host-only, synchronized and preserved for later players', () => {
  const { game, peer } = harness();
  const host = peer(), guest = peer(), late = peer();
  const edit = { level: 10, source: { x: -320, z: -30 }, target: { x: -315, z: -30 } };
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  ready(game, host);
  game.handle(guest, { type: 'edit_contours', contourEdits: [edit] });
  assert.match(guest.messages.at(-1).message, /only the host/i);
  game.handle(host, { type: 'edit_contours', contourEdits: [edit] });
  assert.deepEqual(guest.messages.find(message => message.type === 'contours_updated').contourEdits, [edit]);
  assert.ok(game.room.players.every(player => !player.ready));
  connect(game, late, 'Late');
  assert.deepEqual(late.messages.find(message => message.type === 'joined').contourEdits, [edit]);
  game.handle(host, { type: 'edit_contours', contourEdits: [{ ...edit, level: 123 }] });
  assert.match(host.messages.at(-1).message, /invalid contour/i);
  ready(game, host, guest, late);
  game.handle(host, { type: 'edit_contours', contourEdits: [] });
  assert.match(host.messages.at(-1).message, /before the countdown/i);
  const other = harness(), creator = other.peer();
  other.game.handle(creator, { type: 'create', name: 'Creator', settings, contourEdits: [edit] });
  assert.deepEqual(creator.messages.find(message => message.type === 'joined').contourEdits, [edit]);
});

test('host track edits are shared, reset readiness and cannot be changed by guests or during countdown', () => {
  const { game, peer } = harness();
  const host = peer();
  const guest = peer();
  connect(game, host, 'Host', true);
  const original = structuredClone(game.room.course.tracks);
  connect(game, guest, 'Guest');
  assert.deepEqual(guest.messages.find(message => message.type === 'joined').tracks, original);
  ready(game, host);
  const edited = original.slice(1);
  game.handle(guest, { type: 'edit_tracks', tracks: edited });
  assert.match(guest.messages.at(-1).message, /only the host/i);
  assert.deepEqual(game.room.course.tracks, original);
  game.handle(host, { type: 'edit_tracks', tracks: edited });
  assert.deepEqual(game.room.course.tracks, edited);
  assert.deepEqual(guest.messages.find(message => message.type === 'tracks_updated').tracks, edited);
  assert.ok(game.room.players.every(player => !player.ready));
  game.handle(host, { type: 'edit_tracks', tracks: [[{ x: 0, z: 0 }, { x: 0, z: 0 }]] });
  assert.match(host.messages.at(-1).message, /apart/i);
  assert.deepEqual(game.room.course.tracks, edited);
  ready(game, host, guest);
  game.handle(host, { type: 'edit_tracks', tracks: [] });
  assert.match(host.messages.at(-1).message, /before the countdown/i);
  assert.deepEqual(game.room.course.tracks, edited);
});

test('a host can create a multiplayer event using previously edited tracks', () => {
  const { game, peer } = harness();
  const host = peer();
  const guest = peer();
  game.handle(host, { type: 'create', name: 'Host', settings, tracks: [] });
  connect(game, guest, 'Guest');
  assert.deepEqual(game.room.course.tracks, []);
  assert.deepEqual(guest.messages.find(message => message.type === 'joined').tracks, []);
});

test('host forest edits synchronize, reset readiness and cannot be changed by guests or during countdown', () => {
  const { game, peer } = harness();
  const host = peer();
  const guest = peer();
  const late = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  const edits = game.room.course.forestEdits.slice();
  edits[0] = forestBoundary(game.room.course, 0).map(point => ({ x: point.x + 2, z: point.z }));
  ready(game, guest);
  game.handle(guest, { type: 'edit_forest', forestEdits: edits });
  assert.match(guest.messages.at(-1).message, /only the host/i);
  game.handle(host, { type: 'edit_forest', forestEdits: edits });
  assert.ok(game.room.players.every(player => !player.ready));
  assert.deepEqual(guest.messages.find(message => message.type === 'forest_updated').forestEdits, edits);
  connect(game, late, 'Late');
  assert.deepEqual(late.messages.find(message => message.type === 'joined').forestEdits, edits);
  game.handle(host, { type: 'edit_forest', forestEdits: [] });
  assert.match(host.messages.at(-1).message, /forest/i);
  ready(game, host, guest, late);
  game.handle(host, { type: 'edit_forest', forestEdits: edits });
  assert.match(host.messages.at(-1).message, /before the countdown/i);
});

test('a host can create an event with previously edited forest boundaries', () => {
  const { game, peer } = harness();
  const host = peer();
  const guest = peer();
  const course = createCourse(settings);
  const forestEdits = course.forestEdits.slice();
  forestEdits[0] = forestBoundary(course, 0).map(point => ({ x: point.x + 2, z: point.z }));
  game.handle(host, { type: 'create', name: 'Host', settings, forestEdits });
  connect(game, guest, 'Guest');
  assert.deepEqual(guest.messages.find(message => message.type === 'joined').forestEdits, forestEdits);
});

test('host lake edits synchronize and reset readiness, while guests and countdown edits are rejected', () => {
  const { game, peer } = harness();
  const host = peer();
  const guest = peer();
  const late = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  const course = game.room.course;
  let lakeLayout;
  for (let x = -300; x <= 300 && !lakeLayout; x += 50) for (let z = -300; z <= 300 && !lakeLayout; z += 50) {
    const center = { x, z };
    const boundary = Array.from({ length: FOREST_BOUNDARY_POINTS }, (_, i) => ({
      x: x + 15 * Math.cos(i * Math.PI * 2 / FOREST_BOUNDARY_POINTS),
      z: z + 15 * Math.sin(i * Math.PI * 2 / FOREST_BOUNDARY_POINTS)
    }));
    const candidate = [...course.lakeLayout, { source: null, center, boundary }];
    if (!lakeLayoutError(course, candidate)) lakeLayout = candidate;
  }
  assert.ok(lakeLayout);
  ready(game, guest);
  game.handle(guest, { type: 'edit_lakes', lakeLayout });
  assert.match(guest.messages.at(-1).message, /only the host/i);
  game.handle(host, { type: 'edit_lakes', lakeLayout });
  assert.ok(game.room.players.every(player => !player.ready));
  assert.deepEqual(guest.messages.find(message => message.type === 'lakes_updated').lakeLayout, lakeLayout);
  connect(game, late, 'Late');
  assert.deepEqual(late.messages.find(message => message.type === 'joined').lakeLayout, lakeLayout);
  ready(game, host, guest, late);
  game.handle(host, { type: 'edit_lakes', lakeLayout: [] });
  assert.match(host.messages.at(-1).message, /before the countdown/i);
  const other = harness();
  const creator = other.peer();
  other.game.handle(creator, { type: 'create', name: 'Creator', settings, lakeLayout });
  assert.deepEqual(creator.messages.find(message => message.type === 'joined').lakeLayout, lakeLayout);
});

test('control edits synchronize, reset readiness and move all start positions', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  const late = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  const course = game.room.course;
  const controls = course.controls.map(({ x, z, number }) => ({ x, z, number }));
  const start = { x: course.start.x + 2, z: course.start.z };
  controls[0].number = Array.from({ length: 91 }, (_, i) => i + 20)
    .find(number => !controls.some(control => control.number === number));
  controls[0].x += 1;
  const removed = controls.pop();
  controls.push({ ...removed, z: removed.z + 1 });
  assert.equal(controlLayoutError(course, start, controls), null);
  const layout = { start, controls };
  ready(game, guest);
  game.handle(guest, { type: 'edit_controls', ...layout });
  assert.match(guest.messages.at(-1).message, /only the host/i);
  game.handle(host, { type: 'edit_controls', ...layout });
  assert.ok(game.room.players.every(player => !player.ready));
  assert.deepEqual(guest.messages.find(message => message.type === 'controls_updated').layout, layout);
  for (const player of game.room.players) {
    assert.ok(Math.abs(Math.hypot(player.position.x - start.x, player.position.z - start.z) - 5) < 1e-8);
    assert.deepEqual(player.route, [player.position]);
    assert.deepEqual(guest.messages.find(message => message.type === 'controls_updated').positions.find(item => item.id === player.id).position, player.position);
  }
  connect(game, late, 'Late');
  assert.deepEqual(late.messages.find(message => message.type === 'joined').layout, layout);
  assert.equal(course.generatedControls, settings.controls);
  game.handle(host, { type: 'edit_controls', start, controls: [controls[0], controls[0]] });
  assert.match(host.messages.at(-1).message, /unique/i);
  ready(game, host, guest, late);
  game.handle(host, { type: 'edit_controls', start, controls: [] });
  assert.match(host.messages.at(-1).message, /before the countdown/i);
  advance(10000);
  host.player.position = { x: controls[0].x, z: controls[0].z };
  game.handle(host, { type: 'punch', index: 0 });
  assert.equal(host.player.points, Math.floor(controls[0].number / 10) * 10);
  host.player.position = { ...start };
  game.handle(host, { type: 'finish' });
  assert.equal(host.player.status, 'finished');
});

test('creating a multiplayer event preserves edited control layouts and generator settings', () => {
  const { game, peer } = harness();
  const host = peer();
  const guest = peer();
  const original = createCourse(settings);
  const layout = {
    start: { x: original.start.x + 2, z: original.start.z },
    controls: original.controls.slice(1).map(({ x, z, number }) => ({ x, z, number }))
  };
  game.handle(host, { type: 'create', name: 'Host', settings, layout });
  connect(game, guest, 'Guest');
  assert.deepEqual(guest.messages.find(message => message.type === 'joined').layout, layout);
  assert.deepEqual(game.room.course.peaks, original.peaks);
  assert.equal(game.room.course.generatedControls, settings.controls);
  assert.equal(game.room.course.controls.length, settings.controls - 1);
});

test('players punch independently and results wait for finishes and DNF, exposing only actual routes', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  const third = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  connect(game, third, 'Third');
  ready(game, host, guest, third);
  advance(10000);
  const index = game.room.course.controls.findIndex(control =>
    [host, guest].every(client => !crossesCliff(game.room.course, client.player.position, control)));
  assert.notEqual(index, -1);
  const control = game.room.course.controls[index];
  moveTo(game, advance, host, control);
  game.handle(host, { type: 'punch', index, plannedRoute: 'PRIVATE-PLAN' });
  assert.equal(host.player.found.has(index), true);
  assert.equal(guest.player.found.has(index), false);
  assert.equal(guest.messages.some(message => message.type === 'punched'), false);
  moveTo(game, advance, guest, control);
  game.handle(guest, { type: 'punch', index });
  assert.equal(guest.player.found.has(index), true);
  game.handle(guest, { type: 'punch', index });
  assert.match(guest.messages.at(-1).message, /cannot punch/i);
  moveTo(game, advance, host, game.room.course.start);
  game.handle(host, { type: 'finish' });
  game.handle(third, { type: 'finish' });
  assert.equal(host.messages.some(message => message.type === 'results'), false);
  assert.equal(third.messages.some(message => message.type === 'results'), false);
  game.disconnect(guest);
  const results = host.messages.find(message => message.type === 'results');
  assert.ok(results);
  assert.deepEqual(results.players.map(player => player.status), ['finished', 'dnf', 'finished']);
  assert.equal(results.players[0].result.points, Math.floor(control.number / 10) * 10);
  assert.ok(results.players[0].route.length > 2);
  assert.ok(results.players[1].route.length > 2);
  assert.ok(!JSON.stringify(results).includes('PRIVATE-PLAN'));
  assert.ok(results.players.every(player => !('plannedRoute' in player)));
  assert.equal(game.room, null);
});

test('lobby host departure closes the room and active host departure is DNF', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  ready(game, host, guest);
  game.disconnect(host);
  assert.equal(game.room, null);
  assert.equal(guest.messages.at(-1).type, 'room_closed');
  assert.equal(guest.player, null);

  const newHost = peer();
  const newGuest = peer();
  connect(game, newHost, 'New host', true);
  connect(game, newGuest, 'New guest');
  ready(game, newHost, newGuest);
  advance(10000);
  game.disconnect(newHost);
  assert.equal(game.room.players[0].status, 'dnf');
  assert.equal(newGuest.messages.some(message => message.type === 'results'), false);
  game.handle(newGuest, { type: 'finish' });
  assert.deepEqual(newGuest.messages.find(message => message.type === 'results').players.map(player => player.status), ['dnf', 'finished']);
});

test('quitting marks active players DNF but preserves a player who already finished', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  const quitter = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  connect(game, quitter, 'Quitter');
  ready(game, host, guest, quitter);
  advance(10000);
  game.handle(host, { type: 'finish' });
  game.handle(host, { type: 'leave' });
  game.handle(quitter, { type: 'leave' });
  assert.equal(guest.messages.some(message => message.type === 'results'), false);
  game.handle(guest, { type: 'finish' });
  const results = guest.messages.find(message => message.type === 'results');
  assert.deepEqual(results.players.map(player => player.status), ['finished', 'finished', 'dnf']);
  assert.equal(host.player, null);
  assert.equal(quitter.player, null);
});

test('a disconnect after the scheduled start is DNF even if the timer is delayed', () => {
  const { game, peer, elapse } = harness();
  const host = peer();
  const guest = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  ready(game, host, guest);
  elapse(10000);
  game.disconnect(host);
  assert.equal(game.room.phase, 'active');
  assert.equal(game.room.players[0].status, 'dnf');
  assert.ok(guest.messages.some(message => message.type === 'started'));
});

test('implausible movement is corrected and cannot be used to punch remotely', () => {
  const { game, peer, advance } = harness();
  const host = peer();
  const guest = peer();
  connect(game, host, 'Host', true);
  connect(game, guest, 'Guest');
  ready(game, host, guest);
  advance(10000);
  const position = { ...host.player.position };
  const control = game.room.course.controls[0];
  game.handle(host, { type: 'position', x: control.x, z: control.z, yaw: 0 });
  assert.equal(host.messages.at(-1).type, 'correction');
  assert.deepEqual(host.player.position, position);
  game.handle(host, { type: 'punch', index: 0 });
  assert.match(host.messages.at(-1).message, /cannot punch/i);
});
