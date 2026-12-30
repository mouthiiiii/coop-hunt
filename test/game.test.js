import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, cleanProfile } from '../server/game.js';
import { DT, ARENA, SPEED, MAX_HP, SKILLS } from '../shared/rules.js';

const who = (skill = 'spin') => ({ name: 'a', color: 0x4f8cff, skill });
function setup(...skills) {
  const room = new Room('TEST', () => 0.5);
  const ps = skills.map((s) => room.addPlayer(who(s)));
  room.mobs = [];
  room.respawns = [];
  return [room, ...ps];
}
let q = 0;
const input = (o = {}) => ({ q: ++q, x: 0, z: 0, y: 0, ...o });
const mob = (room, x, z, hp = 60) => { room.spawnMob(); Object.assign(room.mobs.at(-1), { x, z, hp }); return room.mobs.at(-1); };

test('sending many inputs at once does not make a player faster', () => {
  const [room, p] = setup('spin');
  const x0 = p.body.x;
  for (let t = 0; t < 30; t++) {
    for (let i = 0; i < 5; i++) room.pushInput(p, input({ x: 1000 }));
    room.tick();
  }
  assert.ok(p.body.x - x0 <= SPEED * DT * 37, `moved ${p.body.x - x0}`);
});

test('players stay inside the arena and bad input is ignored', () => {
  const [room, p] = setup('spin');
  room.pushInput(p, { q: ++q, x: 'x', z: 0, y: 0 });
  assert.equal(p.queue.length, 0);
  for (let t = 0; t < 400; t++) { room.pushInput(p, input({ x: 1 })); room.mobs = []; room.tick(); }
  assert.ok(Math.hypot(p.body.x, p.body.z) <= ARENA + 1e-6);
});

test('attack hits in front only, and has a cooldown', () => {
  const [room, p] = setup('spin');
  Object.assign(p.body, { x: 0, z: 0 });
  const front = mob(room, 0, 2);
  const back = mob(room, 0, -2);
  for (let i = 0; i < 3; i++) { room.pushInput(p, input({ a: 1 })); room.tick(); }
  assert.equal(front.hp, 42);
  assert.equal(back.hp, 60);
});

test('a kill gives each player separate loot', () => {
  const [room, a, b] = setup('spin', 'heal');
  Object.assign(a.body, { x: 0, z: 0 });
  Object.assign(b.body, { x: 20, z: 0 });
  room.random = () => 0.1;
  mob(room, 0, 2, 1);
  room.pushInput(a, input({ a: 1 }));
  room.tick();
  assert.equal(room.kills, 1);
  assert.equal(b.drops.length, 3);
  const snaps = new Map(room.snapshots());
  assert.ok(snaps.get(b.id).dr.every((d) => !snaps.get(a.id).dr.some((e) => e.id === d.id)));
});

test('heal skill helps teammates in range and never overheals', () => {
  const [room, a, b] = setup('heal', 'spin');
  b.hp = 30; a.hp = 95;
  room.pushInput(a, input({ s: 1 }));
  room.tick();
  assert.ok(Math.abs(b.hp - (30 + SKILLS.heal.heal)) < 0.1);
  assert.ok(a.hp <= MAX_HP);
});

test('dodging avoids a bite', () => {
  const [room, p] = setup('spin');
  const m = mob(room, p.body.x + 1, p.body.z);
  Object.assign(m, { state: 'windup', t: DT / 2 });
  room.pushInput(p, input({ r: 1, x: -1 }));
  room.tick();
  assert.equal(p.hp, MAX_HP);
});

test('a teammate can revive, and a full wipe restarts the fight', () => {
  const [room, a, b] = setup('spin', 'spin');
  b.hp = 1; room.hurt(b);
  assert.ok(b.body.down);
  Object.assign(b.body, { x: a.body.x + 1, z: a.body.z });
  for (let t = 0; t < 70; t++) { room.mobs = []; room.tick(); }
  assert.equal(b.body.down, false);
  a.hp = 1; b.hp = 1; room.hurt(a); room.hurt(b);
  for (let t = 0; t < 130; t++) room.tick();
  assert.ok(!a.body.down && !b.body.down);
  assert.equal(room.mobs.length, room.mobTarget);
});

test('profiles are cleaned', () => {
  const p = cleanProfile({ name: '  一二三四五六七八九十一二三四\n', color: 5, skill: '__proto__' });
  assert.equal(p.name, '一二三四五六七八九十一二');
  assert.equal(p.color, 0x4f8cff);
  assert.equal(p.skill, 'spin');
});
