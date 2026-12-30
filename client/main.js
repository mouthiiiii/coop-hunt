import * as THREE from 'three';
import { DT, ARENA, ATTACK, SKILLS, COLORS, MOB, MAX_HP, ROLL_CD, newBody, stepBody } from '../shared/rules.js';
import { DemoSocket } from './demo.js';
import { makeHero, makeSlime, makeDrop, makeSlash, makeWave, makeWorld } from './models.js';

const $ = (id) => document.getElementById(id);
const DEMO = import.meta.env.VITE_DEMO === 'true'; // 展示版：不連伺服器，在瀏覽器裡和機器人一起打
document.body.classList.toggle('demo', DEMO);
const LOOT = { hide: '獸皮', ore: '礦石', crystal: '魔晶' };
const DELAY = 130; // ms behind the newest snapshot, so others move smoothly between two known points

// ---------- scene ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9d8d0);
scene.fog = new THREE.Fog(0xa9d8d0, 38, 75);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 150);
const CAM = new THREE.Vector3(0, 15, 12);
const sun = makeWorld(scene, ARENA);
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- state ----------
let ws = null;
let me = null;       // { id, skill }
let body = newBody(0, 0);
let prev = { x: 0, z: 0 };
let slip = { x: 0, z: 0 }; // visual offset that hides small server corrections
let pending = [];
let seq = 0;
let snaps = [];
let latest = null;
const heroes = new Map();
const slimes = new Map();
const drops = new Map();
const effects = [];
const pops = [];
let shake = 0;

// ---------- input ----------
const keys = new Set();
const mouse = new THREE.Vector2(0, -0.3);
let firing = false;
let wantRoll = false;
let wantSkill = false;
const playing = () => me !== null;
addEventListener('keydown', (e) => {
  if (!playing()) return;
  keys.add(e.code);
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) wantRoll = true; }
  if (e.code === 'KeyQ' && !e.repeat) wantSkill = true;
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); firing = false; });
addEventListener('pointermove', (e) => mouse.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2));
$('view').addEventListener('pointerdown', (e) => { if (e.button === 0) firing = true; if (e.button === 2) wantSkill = true; });
addEventListener('pointerup', (e) => { if (e.button === 0) firing = false; });
addEventListener('contextmenu', (e) => { if (playing()) e.preventDefault(); });

const ray = new THREE.Raycaster();
const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
const aimAt = new THREE.Vector3();
function readInput() {
  const on = (...c) => (c.some((k) => keys.has(k)) ? 1 : 0);
  ray.setFromCamera(mouse, camera);
  let yaw = body.yaw;
  if (ray.ray.intersectPlane(ground, aimAt)) yaw = Math.atan2(aimAt.x - body.x, aimAt.z - body.z);
  const input = {
    q: ++seq, yaw,
    mx: on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft'),
    mz: on('KeyS', 'ArrowDown') - on('KeyW', 'ArrowUp'),
    atk: firing, skill: wantSkill, roll: wantRoll,
  };
  wantSkill = wantRoll = false;
  return input;
}

// ---------- sound: tiny synthesised blips, no files ----------
let audio = null;
function blip(freq, to, time, type = 'triangle', vol = 0.12) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + time);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + time);
  o.connect(g).connect(audio.destination);
  o.start(); o.stop(t + time);
}

// ---------- network ----------
function join(profile) {
  audio ??= new AudioContext();
  $('go').disabled = true;
  $('error').textContent = '';
  ws = DEMO ? new DemoSocket() : new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  let problem = '';
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', ...profile }));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'err') { problem = m.m; ws.close(); }
    if (m.t === 'in') enter(m, profile);
    if (m.t === 's') onSnapshot(m);
  };
  ws.onclose = () => leave(problem || (playing() ? '和伺服器的連線中斷了。' : '連不上伺服器，請確認遊戲有啟動。'));
}

function enter(m, profile) {
  me = { id: m.id, skill: profile.skill };
  pending = []; snaps = []; seq = 0; latest = null; last = 0;
  if (!DEMO) history.replaceState(null, '', `#${m.room}`);
  $('room').textContent = m.room;
  $('s-skill').querySelector('span').textContent = SKILLS[me.skill].name;
  $('menu').hidden = true;
  $('hud').hidden = false;
  document.activeElement?.blur();
}

function leave(why) {
  me = null;
  keys.clear(); firing = false;
  for (const h of heroes.values()) { scene.remove(h.root); h.tag.remove(); }
  for (const s of slimes.values()) { scene.remove(s.root); s.dispose(); }
  for (const d of drops.values()) scene.remove(d);
  heroes.clear(); slimes.clear(); drops.clear();
  $('menu').hidden = false;
  $('hud').hidden = true;
  $('go').disabled = false;
  $('code').value = location.hash.slice(1, 5);
  labelGo();
  $('error').textContent = why;
}

function onSnapshot(s) {
  const first = !latest;
  latest = s;
  s.at = performance.now();
  snaps.push(s);
  if (snaps.length > 20) snaps.shift();

  // Start from the server's truth, then replay inputs it has not processed yet.
  const before = { x: body.x, z: body.z };
  pending = pending.filter((i) => i.q > s.ack);
  body = { ...s.you };
  for (const i of pending) stepBody(body, i, me.skill);
  const dx = before.x - body.x, dz = before.z - body.z;
  if (first || Math.hypot(dx, dz) > 3) { slip = { x: 0, z: 0 }; prev = { x: body.x, z: body.z }; }
  else { slip.x += dx; slip.z += dz; prev.x -= dx; prev.z -= dz; }

  for (const e of s.ev) onEvent(e, s);
  hud(s);
}

function onEvent(e, s) {
  const mine = e.p === me.id;
  const hero = heroes.get(e.p);
  if (e.t === 'atk' && !mine && hero) swing(hero);
  if (e.t === 'skill' && !mine) castFx(hero, e.k, e.x, e.z);
  if (e.t === 'hit') {
    const m = slimes.get(e.m);
    if (m) m.flash = 1;
    pop(`${e.n}`, e.x, 1.8, e.z);
    if (mine) { shake = Math.max(shake, 0.12); blip(220, 90, 0.1, 'square', 0.06); }
  }
  if (e.t === 'die') { wave(0x9b5de5, e.x, e.z, 1.8, 0.35); blip(300, 60, 0.22, 'triangle', 0.12); }
  if (e.t === 'bite' && slimes.get(e.m)) slimes.get(e.m).lunge = 1;
  const who = s.ps.find((p) => p.id === e.p);
  if (e.t === 'hurt' && who) {
    pop(`-${e.n}`, who.x, 2.2, who.z, 'hurt');
    if (mine) { shake = 0.35; blip(140, 50, 0.2, 'sawtooth', 0.1); }
  }
  if (e.t === 'heal' && who) pop(`+${e.n}`, who.x, 2.2, who.z, 'heal');
  if (e.t === 'loot' && mine) { pop(`+1 ${LOOT[e.k]}`, body.x, 2.4, body.z, 'loot'); blip(620, 1100, 0.12, 'sine', 0.1); }
}

// ---------- effects ----------
function pop(text, x, y, z, kind = '') {
  const el = document.createElement('div');
  el.className = `pop ${kind}`;
  el.textContent = text;
  $('labels').append(el);
  pops.push({ el, at: new THREE.Vector3(x + (Math.random() - 0.5) * 0.6, y, z), age: 0 });
}
function wave(color, x, z, radius, time) {
  const obj = makeWave(color);
  obj.position.set(x, 0.08, z);
  scene.add(obj);
  effects.push({ obj, age: 0, time, radius });
}
function swing(h) {
  h.swing = 1;
  const obj = makeSlash();
  obj.position.copy(h.root.position).setY(0.8);
  obj.rotation.y = h.yaw; // not root.rotation, which also carries the spin animation
  scene.add(obj);
  effects.push({ obj, age: 0, time: 0.16 });
}
function castFx(h, kind, x, z) {
  if (kind === 'spin') { if (h) h.spin = 1; wave(0xffe08a, x, z, SKILLS.spin.radius, 0.35); blip(180, 520, 0.25, 'sawtooth', 0.07); }
  else { wave(0x7cf29a, x, z, SKILLS.heal.radius, 0.6); blip(440, 880, 0.35, 'sine', 0.12); }
}

// ---------- drawing ----------
const v = new THREE.Vector3();
function place(el, pos) {
  v.copy(pos).project(camera);
  el.style.transform = `translate(${((v.x + 1) / 2) * innerWidth}px, ${((1 - v.y) / 2) * innerHeight}px) translate(-50%, -100%)`;
}
const turn = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

function between(now) {
  const at = now - DELAY;
  let i = snaps.length - 1;
  while (i > 0 && snaps[i].at > at) i--;
  const a = snaps[i], b = snaps[i + 1] ?? a;
  const t = a === b ? 0 : Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at)));
  const mix = (list) => a[list].map((o) => {
    const n = b[list].find((q) => q.id === o.id) ?? o;
    return { ...o, x: o.x + (n.x - o.x) * t, z: o.z + (n.z - o.z) * t, y: turn(o.y, n.y, t) };
  });
  return { ps: mix('ps'), ms: mix('ms') };
}

function sync(map, list, make, drop) {
  const seen = new Set();
  for (const o of list) { seen.add(o.id); if (!map.has(o.id)) map.set(o.id, make(o)); }
  for (const [id, o] of map) if (!seen.has(id)) { drop(o); map.delete(id); }
}

function drawHero(h, p, dt) {
  const { root, rig } = h;
  const speed = Math.hypot(p.x - root.position.x, p.z - root.position.z) / Math.max(dt, 0.001);
  root.position.set(p.x, 0, p.z);
  h.yaw = p.y;
  h.swing = Math.max(0, h.swing - dt / 0.22);
  h.spin = Math.max(0, h.spin - dt / 0.35);
  h.walk += dt * Math.min(speed, 8) * 2.2;
  const stride = Math.min(1, speed / 5);
  h.legs[0].rotation.x = Math.sin(h.walk) * 0.8 * stride;
  h.legs[1].rotation.x = -h.legs[0].rotation.x;
  root.rotation.y = p.y + h.spin * Math.PI * 4;
  h.arm.rotation.y = h.swing > 0 ? 1.3 - (1 - h.swing) * 2.8 : 0;
  rig.position.y = p.d ? 0.3 : p.r ? 0.15 : Math.abs(Math.sin(h.walk)) * 0.07 * stride;
  rig.rotation.x = p.d ? -Math.PI / 2 : p.r ? 0.9 : 0;
  h.tag.textContent = p.d ? `${p.n} 倒地 ${Math.round(p.v * 100)}%` : p.n;
  place(h.tag, v.set(p.x, p.d ? 1.2 : 2.25, p.z));
}

function drawSlime(s, m, dt, time) {
  s.root.position.set(m.x, 0, m.z);
  s.root.rotation.y = m.y;
  s.flash = Math.max(0, s.flash - dt * 6);
  s.lunge = Math.max(0, (s.lunge ?? 0) - dt * 4);
  const wob = Math.sin(time * 7 + s.phase) * 0.08;
  const squash = m.w ? 0.65 : 0.9 + wob;
  s.blob.scale.set(1.1 - wob * 0.5 + (m.w ? 0.2 : 0), squash + s.lunge * 0.5, 1.1 - wob * 0.5 + s.lunge * 0.4);
  s.skin.emissive.setScalar(s.flash * 0.8);
  s.warn.scale.setScalar(MOB.range + 0.5);
  s.warn.material.opacity = m.w ? 0.35 : 0;
  s.bar.visible = m.hp < MOB.hp;
  s.bar.rotation.set(-0.89, 0, 0);
  s.bar.rotation.y = 0;
  s.bar.quaternion.premultiply(s.root.quaternion.clone().invert());
  const part = Math.max(0.001, m.hp / MOB.hp);
  s.fill.scale.x = part;
  s.fill.position.x = (part - 1) / 2;
}

const party = new Map();
function hud(s) {
  const self = s.ps.find((p) => p.id === me.id);
  $('hp').querySelector('i').style.transform = `scaleX(${self.hp / MAX_HP})`;
  $('hp').querySelector('span').textContent = `${self.hp} / ${MAX_HP}`;
  for (const el of $('bag').querySelectorAll('[data-k]')) el.textContent = s.bag[el.dataset.k];
  $('kills').textContent = s.kills;
  const cd = (id, left, full) => { $(id).querySelector('i').style.transform = `scaleY(${left / full})`; };
  cd('s-skill', body.skillCd, SKILLS[me.skill].cd);
  cd('s-roll', body.rollCd, ROLL_CD);

  const mates = s.ps.filter((p) => p.id !== me.id);
  sync(party, mates, () => {
    const el = document.createElement('div');
    el.className = 'mate';
    el.append(document.createElement('span'), document.createElement('i'));
    $('party').append(el);
    return el;
  }, (el) => el.remove());
  for (const p of mates) {
    const el = party.get(p.id);
    el.classList.toggle('down', !!p.d);
    el.firstChild.textContent = p.d ? `${p.n} 倒地，快去救` : p.n;
    el.lastChild.style.transform = `scaleX(${p.d ? p.v : p.hp / MAX_HP})`;
  }
  $('notice').textContent = s.wipe ? '全隊倒下，重新開始中'
    : self.d ? '你倒下了，等隊友靠近扶起你'
      : mates.length ? '' : '把邀請連結傳給朋友，一起打';
}

let last = 0;
let acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000 || 0);
  last = now;
  const time = now / 1000;

  if (me && latest) {
    acc += dt;
    while (acc >= DT) {
      acc -= DT;
      const input = readInput();
      prev = { x: body.x, z: body.z };
      const act = stepBody(body, input, me.skill);
      pending.push(input);
      if (pending.length > 90) pending.shift();
      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ t: 'i', q: input.q, x: input.mx, z: input.mz, y: input.yaw, a: +input.atk, s: +input.skill, r: +input.roll }));
      }
      const h = heroes.get(me.id);
      if (act === 'attack' && h) { swing(h); blip(500, 200, 0.08, 'triangle', 0.05); }
      if (act === 'skill') castFx(h, me.skill, body.x, body.z);
    }
    const ease = Math.exp(-dt * 12);
    slip.x *= ease; slip.z *= ease;

    const world = between(now);
    const self = latest.ps.find((p) => p.id === me.id);
    const t = acc / DT;
    const own = {
      ...self, y: body.yaw, d: body.down, r: body.roll > 0,
      x: prev.x + (body.x - prev.x) * t + slip.x, z: prev.z + (body.z - prev.z) * t + slip.z,
    };
    const ps = [own, ...world.ps.filter((p) => p.id !== me.id)];
    sync(heroes, ps, (p) => {
      const h = makeHero(p.c, p.id === me.id);
      h.root.position.set(p.x, 0, p.z);
      h.tag = document.createElement('div');
      h.tag.className = 'tag';
      $('labels').append(h.tag);
      scene.add(h.root);
      return h;
    }, (h) => { scene.remove(h.root); h.tag.remove(); });
    sync(slimes, world.ms, () => { const s = makeSlime(); scene.add(s.root); return s; }, (s) => { scene.remove(s.root); s.dispose(); });
    sync(drops, latest.dr, (d) => { const m = makeDrop(d.k); m.position.set(d.x, 0.5, d.z); scene.add(m); return m; }, (m) => scene.remove(m));

    shake = Math.max(0, shake - dt * 1.2);
    camera.position.set(own.x + (Math.random() - 0.5) * shake, CAM.y, own.z + CAM.z + (Math.random() - 0.5) * shake);
    camera.lookAt(own.x, 0.8, own.z);
    camera.updateMatrixWorld();
    sun.target.position.set(own.x, 0, own.z);
    sun.position.set(own.x + 12, 24, own.z + 10);

    for (const p of ps) drawHero(heroes.get(p.id), p, dt);
    for (const m of world.ms) drawSlime(slimes.get(m.id), m, dt, time);
    for (const [id, d] of drops) { d.rotation.y = time * 2 + id; d.position.y = 0.5 + Math.sin(time * 3 + id) * 0.12; }
  } else {
    camera.position.set(Math.sin(time * 0.08) * 24, 13, Math.cos(time * 0.08) * 24);
    camera.lookAt(0, 1, 0);
  }

  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i];
    e.age += dt / e.time;
    if (e.radius) e.obj.scale.setScalar(e.radius * (1 - (1 - Math.min(1, e.age)) ** 3));
    e.obj.traverse((o) => { if (o.material) o.material.opacity = (o.base ??= o.material.opacity) * Math.max(0, 1 - e.age); });
    if (e.age >= 1) { scene.remove(e.obj); e.obj.traverse((o) => o.material?.dispose()); effects.splice(i, 1); }
  }
  for (let i = pops.length - 1; i >= 0; i--) {
    const p = pops[i];
    p.age += dt / 0.8;
    p.at.y += dt * 1.4;
    p.el.style.opacity = Math.min(1, 2 - p.age * 2);
    place(p.el, p.at);
    if (p.age >= 1) { p.el.remove(); pops.splice(i, 1); }
  }
  renderer.render(scene, camera);
}

// ---------- menu ----------
const saved = JSON.parse(localStorage.getItem('hero') ?? '{}');
COLORS.forEach((c, i) => {
  const el = document.createElement('input');
  Object.assign(el, { type: 'radio', name: 'color', value: c, checked: saved.color ? saved.color === c : i === 0 });
  el.style.setProperty('--c', `#${c.toString(16).padStart(6, '0')}`);
  el.setAttribute('aria-label', ['藍色', '橘色', '綠色', '紫色'][i]);
  $('colors').append(el);
});
$('name').value = saved.name ?? '';
if (saved.skill) $('menu').elements.skill.value = saved.skill;
$('code').value = location.hash.slice(1, 5);
const labelGo = () => { $('go').textContent = DEMO ? '開始玩' : $('code').value.trim() ? '加入房間' : '開新房間'; };
$('code').addEventListener('input', labelGo);
labelGo();
$('menu').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = $('menu').elements;
  const hero = { name: $('name').value, color: Number(f.color.value), skill: f.skill.value };
  localStorage.setItem('hero', JSON.stringify(hero));
  join({ ...hero, room: $('code').value });
});
$('copy').addEventListener('click', async () => {
  let ok = true;
  try { await navigator.clipboard.writeText(location.href); } catch { ok = false; }
  $('copy').textContent = ok ? '已複製' : '請複製網址列';
  $('copy').blur();
  setTimeout(() => { $('copy').textContent = '複製邀請連結'; }, 1500);
});
requestAnimationFrame(frame);
