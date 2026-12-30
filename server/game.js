import {
  DT, ARENA, MAX_PLAYERS, MAX_HP, ATTACK, SKILLS, COLORS, MOB, newBody, stepBody, clampToArena,
} from '../shared/rules.js';

const INPUT_BUDGET = 6; // ticks of input a player may catch up after a network hiccup
const REVIVE_TIME = 2;
const REVIVE_RANGE = 2.2;
const WIPE_TIME = 4;
const DROP_LIFE = 40;
const LOOT = [['hide', 0.7], ['ore', 0.4], ['crystal', 0.2]];

const r2 = (n) => Math.round(n * 100) / 100;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const angleDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

export class Room {
  constructor(code, random = Math.random) {
    this.code = code;
    this.random = random;
    this.players = new Map();
    this.mobs = [];
    this.events = [];
    this.respawns = [];
    this.nextId = 1;
    this.kills = 0;
    this.wipe = 0;
  }

  get full() { return this.players.size >= MAX_PLAYERS; }
  get mobTarget() { return 3 + this.players.size * 2; }

  addPlayer({ name, color, skill }) {
    const id = this.nextId++;
    const a = this.players.size * (Math.PI / 2);
    const p = {
      id, name, color, skill,
      body: newBody(Math.cos(a) * 2, Math.sin(a) * 2),
      hp: MAX_HP, revive: 0, queue: [], budget: INPUT_BUDGET, ack: 0,
      drops: [], bag: { hide: 0, ore: 0, crystal: 0 },
    };
    this.players.set(id, p);
    while (this.mobs.length + this.respawns.length < this.mobTarget) this.spawnMob();
    return p;
  }

  removePlayer(id) { this.players.delete(id); }

  pushInput(p, m) {
    const ok = [m.q, m.x, m.z, m.y].every(Number.isFinite);
    if (!ok || m.q <= (p.queue.at(-1)?.q ?? p.ack)) return;
    if (p.queue.length >= 30) p.queue.shift();
    p.queue.push({ q: m.q, mx: m.x, mz: m.z, yaw: m.y, atk: !!m.a, skill: !!m.s, roll: !!m.r });
  }

  spawnMob() {
    let best = null;
    for (let i = 0; i < 8; i++) { // prefer a spot away from the players
      const a = this.random() * Math.PI * 2;
      const r = ARENA * (0.45 + this.random() * 0.5);
      const spot = { x: Math.cos(a) * r, z: Math.sin(a) * r };
      spot.gap = Math.min(99, ...[...this.players.values()].map((p) => dist(p.body, spot)));
      if (!best || spot.gap > best.gap) best = spot;
      if (best.gap > 10) break;
    }
    this.mobs.push({
      id: this.nextId++, x: best.x, z: best.z, yaw: 0, kx: 0, kz: 0,
      hp: MOB.hp, state: 'idle', t: this.random() * 2,
    });
  }

  tick() {
    for (const p of this.players.values()) {
      p.budget = Math.min(INPUT_BUDGET, p.budget + 1);
      while (p.budget >= 1 && p.queue.length) {
        const input = p.queue.shift();
        p.budget--;
        p.ack = input.q;
        const act = stepBody(p.body, input, p.skill);
        if (act === 'attack') this.attack(p);
        if (act === 'skill') this.useSkill(p);
      }
      if (!p.body.down) p.hp = Math.min(MAX_HP, p.hp + DT);
      this.collect(p);
    }
    for (const m of this.mobs) this.stepMob(m);
    this.separateMobs();
    this.stepRevives();

    this.respawns = this.respawns.map((t) => t - DT);
    while (this.respawns.length && this.respawns[0] <= 0) {
      this.respawns.shift();
      if (this.mobs.length < this.mobTarget) this.spawnMob();
    }
  }

  attack(p) {
    this.events.push({ t: 'atk', p: p.id });
    for (const m of [...this.mobs]) {
      const d = dist(p.body, m);
      const facing = Math.atan2(m.x - p.body.x, m.z - p.body.z);
      if (d < ATTACK.range && (d < 0.9 || angleDiff(facing, p.body.yaw) < ATTACK.halfArc)) {
        this.hitMob(p, m, ATTACK.dmg, ATTACK.knock);
      }
    }
  }

  useSkill(p) {
    const s = SKILLS[p.skill];
    this.events.push({ t: 'skill', p: p.id, k: p.skill, x: r2(p.body.x), z: r2(p.body.z) });
    if (p.skill === 'spin') {
      for (const m of [...this.mobs]) if (dist(p.body, m) < s.radius) this.hitMob(p, m, s.dmg, s.knock);
      return;
    }
    for (const o of this.players.values()) {
      if (o.body.down || dist(p.body, o.body) > s.radius) continue;
      const gain = Math.round(Math.min(s.heal, MAX_HP - o.hp));
      o.hp += gain;
      if (gain) this.events.push({ t: 'heal', p: o.id, n: gain });
    }
  }

  hitMob(p, m, base, knock) {
    const dmg = Math.round(base * (0.9 + this.random() * 0.2));
    const d = dist(p.body, m) || 1;
    m.hp -= dmg;
    m.kx = ((m.x - p.body.x) / d) * knock;
    m.kz = ((m.z - p.body.z) / d) * knock;
    if (m.state === 'idle') { m.state = 'chase'; }
    this.events.push({ t: 'hit', m: m.id, p: p.id, n: dmg, x: r2(m.x), z: r2(m.z) });
    if (m.hp > 0) return;
    this.mobs.splice(this.mobs.indexOf(m), 1);
    this.respawns.push(4);
    this.kills++;
    this.events.push({ t: 'die', m: m.id, x: r2(m.x), z: r2(m.z) });
    // Everyone rolls their own loot, so teammates never compete for it.
    for (const o of this.players.values()) {
      for (const [kind, chance] of LOOT) {
        if (this.random() >= chance) continue;
        const drop = {
          id: this.nextId++, kind, life: DROP_LIFE,
          x: m.x + (this.random() - 0.5) * 2, z: m.z + (this.random() - 0.5) * 2,
        };
        clampToArena(drop);
        o.drops.push(drop);
      }
    }
  }

  collect(p) {
    p.drops = p.drops.filter((d) => {
      if ((d.life -= DT) <= 0) return false;
      if (p.body.down || dist(p.body, d) > 1.5) return true;
      p.bag[d.kind]++;
      this.events.push({ t: 'loot', p: p.id, k: d.kind });
      return false;
    });
  }

  stepMob(m) {
    m.x += m.kx * DT; m.z += m.kz * DT;
    m.kx *= 0.86; m.kz *= 0.86;
    m.t -= DT;

    let target = null;
    let near = MOB.sight;
    for (const p of this.players.values()) {
      const d = dist(p.body, m);
      if (!p.body.down && d < near) { near = d; target = p; }
    }

    if (m.state === 'windup') {
      if (m.t <= 0) {
        m.state = 'rest'; m.t = MOB.rest;
        this.events.push({ t: 'bite', m: m.id });
        for (const p of this.players.values()) {
          if (!p.body.down && p.body.roll <= 0 && dist(p.body, m) < MOB.range + 0.5) this.hurt(p);
        }
      }
    } else if (m.state === 'rest') {
      if (m.t <= 0) m.state = 'chase';
    } else if (target) {
      m.state = 'chase';
      m.yaw = Math.atan2(target.body.x - m.x, target.body.z - m.z);
      if (near < MOB.range) { m.state = 'windup'; m.t = MOB.windup; } else this.walk(m, MOB.speed);
    } else {
      m.state = 'idle';
      if (m.t <= 0) { m.yaw = this.random() * Math.PI * 2; m.t = 2 + this.random() * 2; }
      this.walk(m, 0.8);
    }
    clampToArena(m);
  }

  walk(m, speed) {
    m.x += Math.sin(m.yaw) * speed * DT;
    m.z += Math.cos(m.yaw) * speed * DT;
  }

  separateMobs() {
    for (let i = 0; i < this.mobs.length; i++) {
      for (let j = i + 1; j < this.mobs.length; j++) {
        const a = this.mobs[i], b = this.mobs[j];
        const d = dist(a, b);
        if (d >= 1.3 || d === 0) continue;
        const push = (1.3 - d) / 2 / d;
        const dx = (b.x - a.x) * push, dz = (b.z - a.z) * push;
        a.x -= dx; a.z -= dz; b.x += dx; b.z += dz;
      }
    }
  }

  hurt(p) {
    p.hp = Math.max(0, p.hp - MOB.dmg);
    this.events.push({ t: 'hurt', p: p.id, n: MOB.dmg });
    if (p.hp > 0) return;
    p.body.down = true;
    p.revive = 0;
    this.events.push({ t: 'down', p: p.id });
  }

  stepRevives() {
    const all = [...this.players.values()];
    const up = all.filter((p) => !p.body.down);
    if (all.length && !up.length) {
      this.wipe += DT;
      if (this.wipe >= WIPE_TIME) this.restart(all);
      return;
    }
    this.wipe = 0;
    for (const p of all) {
      if (!p.body.down) continue;
      const helped = up.some((o) => dist(o.body, p.body) < REVIVE_RANGE);
      p.revive = helped ? p.revive + DT : Math.max(0, p.revive - DT);
      if (p.revive >= REVIVE_TIME) this.standUp(p, MAX_HP / 2);
    }
  }

  standUp(p, hp) {
    p.body.down = false;
    p.hp = hp;
    p.revive = 0;
    this.events.push({ t: 'up', p: p.id });
  }

  restart(all) {
    this.wipe = 0;
    this.mobs = [];
    this.respawns = [];
    all.forEach((p, i) => {
      p.body.x = Math.cos(i * Math.PI / 2) * 2;
      p.body.z = Math.sin(i * Math.PI / 2) * 2;
      this.standUp(p, MAX_HP);
    });
    while (this.mobs.length < this.mobTarget) this.spawnMob();
  }

  // One message per player: shared world state plus that player's own body and loot.
  snapshots() {
    const ps = [...this.players.values()].map((p) => ({
      id: p.id, n: p.name, c: p.color, k: p.skill, x: r2(p.body.x), z: r2(p.body.z),
      y: r2(p.body.yaw), hp: Math.ceil(p.hp), d: p.body.down ? 1 : 0, r: p.body.roll > 0 ? 1 : 0,
      v: r2(p.revive / REVIVE_TIME),
    }));
    const ms = this.mobs.map((m) => ({
      id: m.id, x: r2(m.x), z: r2(m.z), y: r2(m.yaw), hp: m.hp, w: m.state === 'windup' ? 1 : 0,
    }));
    const world = { t: 's', ps, ms, ev: this.events, kills: this.kills, wipe: this.wipe > 0 ? 1 : 0 };
    this.events = [];
    return [...this.players.values()].map((p) => [p.id, {
      ...world, ack: p.ack, you: p.body, bag: p.bag,
      dr: p.drops.map((d) => ({ id: d.id, k: d.kind, x: r2(d.x), z: r2(d.z) })),
    }]);
  }
}

export function cleanProfile(m) {
  const name = String(m.name ?? '').replace(/[\p{C}]/gu, '').trim();
  return {
    name: [...name].slice(0, 12).join('') || '冒險者',
    color: COLORS.includes(m.color) ? m.color : COLORS[0],
    skill: Object.hasOwn(SKILLS, m.skill) ? m.skill : 'spin',
  };
}
