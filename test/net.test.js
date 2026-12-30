import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../server/index.js';
import { startBot } from './bot.js';

const until = async (what, fn, ms = 40000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error(`timed out: ${what}`);
};

test('two players share one room, see each other, and farm together', async () => {
  const server = await startServer({ port: 0 });
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const bots = [];
  const add = (o) => { const b = startBot({ url, ...o }); bots.push(b); return b; };
  try {
    const a = add({ name: 'A', skill: 'spin' });
    await until('A joined', () => a.room);
    const b = add({ name: 'B', skill: 'heal', room: a.room.toLowerCase() });
    await until('both visible', () => a.snap?.ps.length === 2 && b.snap?.ps.length === 2);
    assert.equal(server.rooms.size, 1);

    await until('kills and loot', () => a.snap.kills >= 3 && [a, b].every((x) => Object.values(x.snap.bag).some(Boolean)));
    const room = server.rooms.get(a.room);
    assert.ok(room.kills >= 3);

    add({ room: a.room }); add({ room: a.room });
    await until('four players', () => a.snap.ps.length === 4);
    const fifth = add({ room: a.room });
    await until('fifth refused', () => fifth.error);
    const lost = add({ room: 'ZZZZZ' });
    await until('unknown room refused', () => lost.error);

    for (const x of bots) x.ws.close();
    await until('empty room removed', () => server.rooms.size === 0);
  } finally {
    await server.close();
  }
});
