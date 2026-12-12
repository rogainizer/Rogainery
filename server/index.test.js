import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { GameServer } from './game.js';
import { createApp } from './index.js';

function connect(url, origin) {
  const socket = new WebSocket(url, { origin });
  const messages = [];
  const waiters = new Set();
  socket.on('message', data => {
    messages.push(JSON.parse(data.toString()));
    for (const notify of waiters) notify();
  });
  async function waitFor(type) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const index = messages.findIndex(message => message.type === type);
      if (index >= 0) return messages.splice(index, 1)[0];
      await new Promise(resolve => {
        const timer = setTimeout(() => { waiters.delete(notify); resolve(); }, 100);
        const notify = () => { clearTimeout(timer); waiters.delete(notify); resolve(); };
        waiters.add(notify);
      });
    }
    throw new Error(`Timed out waiting for ${type}`);
  }
  return { socket, messages, waitFor, send: message => socket.send(JSON.stringify(message)) };
}

test('HTTP and WebSocket transport enforces origin and completes an event after a disconnect', async t => {
  const server = createApp(new GameServer({ countdownMs: 30 }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = `ws://127.0.0.1:${server.address().port}/ws`;
  const clients = [];
  t.after(async () => {
    for (const client of clients) client.socket.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  const rejected = new WebSocket(url, { origin: 'http://example.invalid' });
  await once(rejected, 'error');

  const host = connect(url, base);
  const guest = connect(url, base);
  clients.push(host, guest);
  await Promise.all([once(host.socket, 'open'), once(guest.socket, 'open')]);
  host.send({ type: 'create', name: 'Host', settings: { seed: 1, size: 800, hills: 1, forest: 1, controls: 6, duration: 5 } });
  await host.waitFor('joined');
  guest.send({ type: 'join', name: 'Guest' });
  await guest.waitFor('joined');
  host.send({ type: 'ready', ready: true });
  guest.send({ type: 'ready', ready: true });
  const [hostStart, guestStart] = await Promise.all([host.waitFor('started'), guest.waitFor('started')]);
  assert.equal(hostStart.startAt, guestStart.startAt);
  host.send({ type: 'finish' });
  await host.waitFor('you_finished');
  assert.equal(host.messages.some(message => message.type === 'results'), false);
  guest.socket.terminate();
  const results = await host.waitFor('results');
  assert.deepEqual(results.players.map(player => player.status), ['finished', 'dnf']);
});
