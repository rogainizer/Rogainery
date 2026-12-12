import { randomUUID } from 'node:crypto';
import { ContourEditError, applyLakeLayout, controlLayoutError, controlPoints, copyContourEdits, copyLakeLayout, createCourse, crossesCliff, forestValidationError, lakeLayoutError, prepareContourEdits, scoreResult, trackValidationError, validCourseSettings, validPositionMapPenalty } from '../src/course.js';
import { maximumMovementSpeed, speedSettingsError } from '../src/speed-settings.js';
const MAX_PLAYERS = 16;
const MAX_ROUTE_POINTS = 10000;

function validName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 24 &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function spawnPosition(start, slot) {
  const angle = slot * Math.PI * 2 / MAX_PLAYERS;
  return { x: start.x + Math.sin(angle) * 5, z: start.z + Math.cos(angle) * 5 };
}

function setControlLayout(course, layout) {
  course.start = { x: layout.start.x, z: layout.start.z };
  course.controls = layout.controls.map(({ x, z, number }) => ({ x, z, number, found: false }));
}

function controlLayout(course) {
  return { start: course.start, controls: course.controls.map(({ x, z, number }) => ({ x, z, number })) };
}

function copyForestEdits(edits) {
  return edits.map(boundary => boundary && boundary.map(({ x, z }) => ({ x, z })));
}

export class GameServer {
  constructor({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, countdownMs = 10000 } = {}) {
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.countdownMs = countdownMs;
    this.room = null;
  }

  send(peer, message) {
    peer.send(message);
  }

  broadcast(message, except = null) {
    for (const player of this.room.players) {
      if (player.peer && player.peer !== except) this.send(player.peer, message);
    }
  }

  lobby() {
    const room = this.room;
    this.broadcast({
      type: 'lobby',
      phase: room.phase,
      startAt: room.startAt,
      serverNow: this.now(),
      players: room.players.map(({ id, name, ready, slot }) => ({ id, name, ready, slot }))
    });
  }

  error(peer, message) {
    this.send(peer, { type: 'error', message });
  }

  handle(peer, message) {
    if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string') {
      this.error(peer, 'Invalid message.');
      return;
    }
    if (message.type === 'ping') {
      if (Number.isFinite(message.sentAt)) this.send(peer, { type: 'pong', sentAt: message.sentAt, serverNow: this.now() });
      return;
    }
    if (message.type === 'create' || message.type === 'join') {
      this.join(peer, message);
      return;
    }
    const room = this.room;
    const player = peer.player;
    if (!room || !player || !room.players.includes(player)) {
      this.error(peer, 'Join an event first.');
      return;
    }
    this.startIfDue();
    if (message.type === 'leave') {
      this.disconnect(peer);
    } else if (message.type === 'ready') {
      if (!['lobby', 'countdown'].includes(room.phase) || typeof message.ready !== 'boolean') {
        this.error(peer, 'Readiness cannot be changed now.');
        return;
      }
      player.ready = message.ready;
      if (room.phase === 'countdown' && !player.ready) this.cancelCountdown();
      this.maybeCountdown();
      this.lobby();
    } else if (message.type === 'edit_contours') {
      if (room.players[0] !== player || room.phase !== 'lobby') {
        return this.error(peer, 'Only the host can edit contours before the countdown.');
      }
      let prepared;
      try {
        prepared = prepareContourEdits(room.course, message.contourEdits);
      } catch (error) {
        if (!(error instanceof ContourEditError)) throw error;
        return this.error(peer, error.message);
      }
      room.course.contourEdits = prepared;
      for (const entry of room.players) entry.ready = false;
      this.broadcast({ type: 'contours_updated', contourEdits: copyContourEdits(prepared) });
      this.lobby();
    } else if (message.type === 'edit_speed_settings') {
      if (room.players[0] !== player || room.phase !== 'lobby') {
        return this.error(peer, 'Only the host can edit speed settings before the countdown.');
      }
      const error = speedSettingsError(message.speedSettings);
      if (error) return this.error(peer, error);
      room.course.speedSettings = { ...message.speedSettings };
      for (const entry of room.players) entry.ready = false;
      this.broadcast({ type: 'speed_settings_updated', speedSettings: room.course.speedSettings });
      this.lobby();
    } else if (message.type === 'edit_tracks') {
      if (room.players[0] !== player || room.phase !== 'lobby') {
        return this.error(peer, 'Only the host can edit tracks before the countdown.');
      }
      const error = trackValidationError(room.course, message.tracks);
      if (error) return this.error(peer, error);
      room.course.tracks = message.tracks.map(track => track.map(({ x, z }) => ({ x, z })));
      for (const entry of room.players) entry.ready = false;
      this.broadcast({ type: 'tracks_updated', tracks: room.course.tracks });
      this.lobby();
    } else if (message.type === 'edit_lakes') {
      if (room.players[0] !== player || room.phase !== 'lobby') {
        return this.error(peer, 'Only the host can edit lakes before the countdown.');
      }
      const error = lakeLayoutError(room.course, message.lakeLayout);
      if (error) return this.error(peer, error);
      applyLakeLayout(room.course, message.lakeLayout);
      for (const entry of room.players) entry.ready = false;
      this.broadcast({ type: 'lakes_updated', lakeLayout: copyLakeLayout(room.course.lakeLayout) });
      this.lobby();
    } else if (message.type === 'edit_forest') {
      if (room.players[0] !== player || room.phase !== 'lobby') {
        return this.error(peer, 'Only the host can edit forests before the countdown.');
      }
      const error = forestValidationError(room.course, message.forestEdits);
      if (error) return this.error(peer, error);
      room.course.forestEdits = copyForestEdits(message.forestEdits);
      for (const entry of room.players) entry.ready = false;
      this.broadcast({ type: 'forest_updated', forestEdits: room.course.forestEdits });
      this.lobby();
    } else if (message.type === 'edit_controls') {
      if (room.players[0] !== player || room.phase !== 'lobby') {
        return this.error(peer, 'Only the host can edit controls before the countdown.');
      }
      const error = controlLayoutError(room.course, message.start, message.controls);
      if (error) return this.error(peer, error);
      setControlLayout(room.course, message);
      for (const entry of room.players) {
        entry.ready = false;
        entry.position = spawnPosition(room.course.start, entry.slot);
        entry.route = [{ ...entry.position }];
      }
      this.broadcast({
        type: 'controls_updated', layout: controlLayout(room.course),
        positions: room.players.map(({ id, position }) => ({ id, position }))
      });
      this.lobby();
    } else if (message.type === 'position') {
      this.position(peer, player, message);
    } else if (message.type === 'punch') {
      this.punch(peer, player, message);
    } else if (message.type === 'position_map_opened') {
      if (room.phase !== 'active' || player.status !== 'active') {
        return this.error(peer, 'The position map penalty can only be applied during an active event.');
      }
      player.positionMapPenaltySeconds += room.course.positionMapPenalty * 60;
      this.send(peer, { type: 'position_map_penalty', seconds: player.positionMapPenaltySeconds });
    } else if (message.type === 'finish') {
      this.finish(peer, player);
    } else {
      this.error(peer, 'Unknown message.');
    }
  }

  join(peer, message) {
    if (peer.player) return this.error(peer, 'You are already in an event.');
    if (!validName(message.name)) return this.error(peer, 'Enter a player name of 1–24 characters.');
    const name = message.name.trim();
    if (message.type === 'create') {
      if (this.room) return this.error(peer, 'An event is already in progress on this server.');
      if (!validCourseSettings(message.settings)) return this.error(peer, 'Invalid course settings.');
      const { seed, size, hills, forest, controls, duration } = message.settings;
      const settings = { seed, size, hills, forest, controls, duration };
      let course;
      try {
        course = createCourse(settings);
      } catch (error) {
        console.error('Unable to generate multiplayer course:', error);
        return this.error(peer, 'Unable to generate this course. Generate new terrain and try again.');
      }
      if (message.positionMapPenalty !== undefined) {
        if (!validPositionMapPenalty(message.positionMapPenalty)) return this.error(peer, 'Invalid position map penalty.');
        course.positionMapPenalty = message.positionMapPenalty;
      }
      if (message.speedSettings !== undefined) {
        const error = speedSettingsError(message.speedSettings);
        if (error) return this.error(peer, error);
        course.speedSettings = { ...message.speedSettings };
      }
      if (message.tracks !== undefined) {
        const error = trackValidationError(course, message.tracks);
        if (error) return this.error(peer, error);
        course.tracks = message.tracks.map(track => track.map(({ x, z }) => ({ x, z })));
      }
      if (message.layout !== undefined) {
        const error = controlLayoutError(course, message.layout?.start, message.layout?.controls);
        if (error) return this.error(peer, error);
        setControlLayout(course, message.layout);
      }
      if (message.forestEdits !== undefined) {
        const error = forestValidationError(course, message.forestEdits);
        if (error) return this.error(peer, error);
        course.forestEdits = copyForestEdits(message.forestEdits);
      }
      if (message.lakeLayout !== undefined) {
        const error = lakeLayoutError(course, message.lakeLayout);
        if (error) return this.error(peer, error);
        applyLakeLayout(course, message.lakeLayout);
      }
      if (message.contourEdits !== undefined) {
        try {
          course.contourEdits = prepareContourEdits(course, message.contourEdits);
        } catch (error) {
          if (!(error instanceof ContourEditError)) throw error;
          return this.error(peer, `Invalid contours: ${error.message}`);
        }
      }
      this.room = { settings, course, phase: 'lobby', players: [], startAt: null, timer: null };
    } else if (!this.room) {
      return this.error(peer, 'There is no event to join yet. Ask the host to create one.');
    }
    const room = this.room;
    if (room.phase !== 'lobby') return this.error(peer, 'This event has already started its countdown.');
    if (room.players.length >= MAX_PLAYERS) return this.error(peer, 'This event is full.');
    if (room.players.some(other => other.name.toLowerCase() === name.toLowerCase())) {
      return this.error(peer, 'That player name is already in use.');
    }
    const slot = Array.from({ length: MAX_PLAYERS }, (_, index) => index)
      .find(index => !room.players.some(other => other.slot === index));
    const position = spawnPosition(room.course.start, slot);
    const player = {
      id: randomUUID(), peer, name, slot, ready: false, status: 'waiting',
      position, yaw: 0, found: new Set(), points: 0, route: [position],
      routeSpacing: 1, lastMovementAt: null, movementBudget: 16, positionMapPenaltySeconds: 0, result: null
    };
    peer.player = player;
    room.players.push(player);
    this.send(peer, {
      type: 'joined', id: player.id, settings: room.settings, positionMapPenalty: room.course.positionMapPenalty, speedSettings: room.course.speedSettings, contourEdits: copyContourEdits(room.course.contourEdits), tracks: room.course.tracks, layout: controlLayout(room.course), forestEdits: room.course.forestEdits, lakeLayout: copyLakeLayout(room.course.lakeLayout), position,
      host: room.players[0] === player, serverNow: this.now()
    });
    this.lobby();
  }

  maybeCountdown() {
    const room = this.room;
    if (room.phase !== 'lobby' || room.players.length < 2 || room.players.some(player => !player.ready)) return;
    room.phase = 'countdown';
    room.startAt = this.now() + this.countdownMs;
    const schedule = () => {
      room.timer = this.setTimer(() => {
        room.timer = null;
        this.startIfDue();
        if (this.room === room && room.phase === 'countdown') schedule();
      }, Math.max(0, room.startAt - this.now()));
    };
    schedule();
  }

  cancelCountdown() {
    const room = this.room;
    if (room.timer) this.clearTimer(room.timer);
    room.timer = null;
    room.phase = 'lobby';
    room.startAt = null;
  }

  startIfDue() {
    const room = this.room;
    if (!room || room.phase !== 'countdown' || this.now() < room.startAt) return;
    room.phase = 'active';
    if (room.timer) this.clearTimer(room.timer);
    room.timer = null;
    for (const player of room.players) {
      player.status = 'active';
      player.lastMovementAt = room.startAt;
      player.movementBudget = Math.max(32, maximumMovementSpeed(room.course.speedSettings) * 1.15) / 2;
    }
    this.broadcast({
      type: 'started', startAt: room.startAt, serverNow: this.now(),
      players: room.players.map(({ id, name, position, yaw }) => ({ id, name, position, yaw }))
    });
  }

  record(player, force = false) {
    const last = player.route[player.route.length - 1];
    if (!last || (Math.hypot(last.x - player.position.x, last.z - player.position.z) >= (force ? 0.01 : player.routeSpacing))) {
      player.route.push({ x: Math.round(player.position.x * 100) / 100, z: Math.round(player.position.z * 100) / 100 });
      if (player.route.length >= MAX_ROUTE_POINTS) {
        player.route = player.route.filter((_, index) => index % 2 === 0 || index === player.route.length - 1);
        player.routeSpacing *= 2;
      }
    }
  }

  position(peer, player, message) {
    const room = this.room;
    if (room.phase !== 'active' || player.status !== 'active') return;
    const { x, z, yaw } = message;
    const limit = room.course.size / 2 - 2;
    if (![x, z, yaw].every(Number.isFinite) || Math.abs(x) > limit || Math.abs(z) > limit || Math.abs(yaw) > 1000000) {
      this.error(peer, 'Invalid position.');
      return;
    }
    const now = this.now();
    const speedLimit = Math.max(32, maximumMovementSpeed(room.course.speedSettings) * 1.15);
    player.movementBudget = Math.min(speedLimit, player.movementBudget + Math.max(0, now - player.lastMovementAt) * speedLimit / 1000);
    player.lastMovementAt = now;
    const next = { x, z };
    const distance = Math.hypot(x - player.position.x, z - player.position.z);
    if (distance > player.movementBudget || crossesCliff(room.course, player.position, next)) {
      this.send(peer, { type: 'correction', position: player.position });
      return;
    }
    player.movementBudget -= distance;
    player.position = next;
    player.yaw = yaw;
    this.record(player);
    this.broadcast({ type: 'position', id: player.id, position: next, yaw }, peer);
  }

  punch(peer, player, message) {
    const room = this.room;
    if (room.phase !== 'active') return this.error(peer, 'The event has not started yet.');
    if (player.status !== 'active') return this.error(peer, 'You have already finished.');
    const index = message.index;
    const control = Number.isInteger(index) ? room.course.controls[index] : null;
    if (!control || player.found.has(index) || Math.hypot(control.x - player.position.x, control.z - player.position.z) >= 12) {
      return this.error(peer, 'Cannot punch that control from your current position.');
    }
    player.found.add(index);
    const points = controlPoints(control.number);
    player.points += points;
    this.record(player, true);
    this.send(peer, { type: 'punched', index, number: control.number, points });
  }

  finish(peer, player) {
    const room = this.room;
    if (room.phase !== 'active') return this.error(peer, 'The event has not started yet.');
    if (player.status !== 'active') return this.error(peer, 'You have already finished.');
    if (Math.hypot(room.course.start.x - player.position.x, room.course.start.z - player.position.z) >= 12) {
      return this.error(peer, 'Return to the finish control before finishing.');
    }
    const elapsed = Math.max(0, (this.now() - room.startAt) / 1000) + player.positionMapPenaltySeconds;
    player.status = 'finished';
    player.result = { ...scoreResult(player.points, room.course.duration * 60 - elapsed), elapsed, positionMapPenaltySeconds: player.positionMapPenaltySeconds, controls: player.found.size };
    this.record(player, true);
    this.send(peer, { type: 'you_finished' });
    this.broadcast({ type: 'player_status', id: player.id, status: player.status });
    this.completeIfDone();
  }

  completeIfDone() {
    const room = this.room;
    if (room.phase !== 'active' || room.players.some(player => player.status === 'active')) return;
    this.broadcast({
      type: 'results',
      players: room.players.map(({ id, name, status, result, route }) => ({ id, name, status, result, route }))
    });
    for (const player of room.players) if (player.peer) player.peer.player = null;
    this.room = null;
  }

  disconnect(peer) {
    this.startIfDue();
    const room = this.room;
    const player = peer.player;
    if (!room || !player || !room.players.includes(player)) return;
    peer.player = null;
    player.peer = null;
    if (room.phase === 'lobby' || room.phase === 'countdown') {
      if (room.phase === 'countdown') this.cancelCountdown();
      if (room.players[0] === player) {
        this.broadcast({ type: 'room_closed', message: 'The host left the lobby. Create a new event to continue.' });
        for (const other of room.players) if (other.peer) other.peer.player = null;
        this.room = null;
      } else {
        room.players = room.players.filter(other => other !== player);
        this.lobby();
      }
      return;
    }
    if (player.status === 'active') {
      player.status = 'dnf';
      this.record(player, true);
      this.broadcast({ type: 'player_status', id: player.id, status: 'dnf' });
    }
    this.completeIfDone();
  }
}
