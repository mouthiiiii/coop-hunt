import * as THREE from 'three';

const mats = new Map();
const mat = (color, extra = {}) => {
  const key = color + JSON.stringify(extra);
  if (!mats.has(key)) mats.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra }));
  return mats.get(key);
};
function part(geo, material, x, y, z, parent, shadow = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  parent.add(m);
  return m;
}

const G = {
  body: new THREE.CylinderGeometry(0.28, 0.42, 0.75, 7),
  head: new THREE.IcosahedronGeometry(0.33, 1),
  hair: new THREE.SphereGeometry(0.37, 7, 4, 0, Math.PI * 2, 0, Math.PI * 0.5),
  limb: new THREE.BoxGeometry(0.17, 0.45, 0.19),
  blade: new THREE.BoxGeometry(0.09, 0.05, 1.15),
  guard: new THREE.BoxGeometry(0.36, 0.09, 0.09),
  slime: new THREE.IcosahedronGeometry(0.7, 1),
  eye: new THREE.SphereGeometry(0.09, 6, 5),
  ring: new THREE.RingGeometry(0.93, 1, 40).rotateX(-Math.PI / 2),
  disc: new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2),
  bar: new THREE.PlaneGeometry(1, 0.13),
  slash: new THREE.RingGeometry(1.2, 2.7, 20, 1, Math.PI / 2 - 1, 2).rotateX(-Math.PI / 2).rotateY(Math.PI),
  hide: new THREE.BoxGeometry(0.42, 0.12, 0.36),
  ore: new THREE.DodecahedronGeometry(0.24),
  crystal: new THREE.OctahedronGeometry(0.27),
};
const glow = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });

export function makeHero(color, mine) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);
  part(G.body, mat(color), 0, 0.82, 0, rig);
  part(G.head, mat(0xf3c9a0), 0, 1.5, 0, rig);
  part(G.hair, mat(0x3d2f2a), 0, 1.54, -0.03, rig);
  const legs = [-0.17, 0.17].map((x) => part(G.limb, mat(0x3a3f55), x, 0.24, 0, rig));
  part(G.limb, mat(0xf3c9a0), -0.45, 0.92, 0, rig);
  const arm = new THREE.Group();
  arm.position.set(0.45, 1.05, 0.05);
  rig.add(arm);
  part(G.limb, mat(0xf3c9a0), 0, -0.12, 0, arm);
  part(G.guard, mat(0x8a5a2b), 0, -0.3, 0.12, arm);
  part(G.blade, mat(0xe8eef2), 0, -0.3, 0.72, arm);
  if (mine) {
    const r = part(G.ring, glow(0xffffff, 0.6), 0, 0.04, 0, root, false);
    r.scale.setScalar(0.75);
  }
  return { root, rig, legs, arm, yaw: 0, swing: 0, spin: 0, walk: 0 };
}

export function makeSlime() {
  const root = new THREE.Group();
  const skin = new THREE.MeshLambertMaterial({ color: 0x9b5de5, flatShading: true });
  const blob = new THREE.Group();
  root.add(blob);
  part(G.slime, skin, 0, 0.55, 0, blob);
  for (const x of [-0.22, 0.22]) part(G.eye, mat(0x1b1626), x, 0.72, 0.6, blob, false);
  const warn = part(G.disc, glow(0xff3b30, 0), 0, 0.05, 0, root, false);
  const bar = new THREE.Group();
  bar.position.y = 1.65;
  part(G.bar, new THREE.MeshBasicMaterial({ color: 0x241a2e }), 0, 0, 0, bar, false);
  const fill = part(G.bar, new THREE.MeshBasicMaterial({ color: 0xff6b5e }), 0, 0, 0.01, bar, false);
  bar.visible = false;
  root.add(bar);
  const dispose = () => { skin.dispose(); warn.material.dispose(); bar.children.forEach((c) => c.material.dispose()); };
  return { root, blob, skin, warn, bar, fill, flash: 0, phase: Math.random() * 6, dispose };
}

export function makeDrop(kind) {
  const color = { hide: 0xb9773f, ore: 0x8d99ae, crystal: 0x3ee6e0 }[kind];
  return part(G[kind], mat(color, kind === 'crystal' ? { emissive: 0x128a8a } : {}), 0, 0.5, 0, new THREE.Group());
}

export const makeSlash = () => new THREE.Mesh(G.slash, glow(0xffffff, 0.75));
export function makeWave(color) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(G.ring, glow(color, 0.9)), new THREE.Mesh(G.disc, glow(color, 0.3)));
  return g;
}

export function makeWorld(scene, radius) {
  const sun = new THREE.DirectionalLight(0xfff1d0, 2.4);
  sun.position.set(12, 24, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 1, far: 70 });
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xdff5ff, 0x5b7a4a, 1.7));

  const disc = (r, color, y) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), mat(color));
    m.position.y = y;
    m.receiveShadow = true;
    scene.add(m);
  };
  disc(90, 0x5f9f62, -0.02);
  disc(radius + 1, 0x86c06c, 0);
  disc(4.5, 0xd8bf8a, 0.01);

  // Scenery is instanced: one draw call per shape keeps older GPUs comfortable.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spots = (n, min, max) => Array.from({ length: n }, () => {
    const a = rnd() * Math.PI * 2, r = min + rnd() * (max - min);
    return [Math.cos(a) * r, Math.sin(a) * r, 0.8 + rnd() * 0.9, rnd() * 6];
  });
  const scatter = (geo, color, list, y) => {
    const im = new THREE.InstancedMesh(geo, mat(color), list.length);
    const o = new THREE.Object3D();
    list.forEach(([x, z, s, r], i) => {
      o.position.set(x, y * s, z); o.scale.setScalar(s); o.rotation.y = r; o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
    });
    im.castShadow = true;
    scene.add(im);
  };
  const trees = spots(110, radius + 2.5, radius + 22);
  scatter(new THREE.CylinderGeometry(0.22, 0.32, 1.6, 6), 0x7a5236, trees, 0.8);
  scatter(new THREE.ConeGeometry(1.5, 2.6, 7), 0x2f7d4f, trees, 2.5);
  scatter(new THREE.ConeGeometry(1.1, 2.1, 7), 0x3f9a5f, trees, 3.8);
  scatter(new THREE.DodecahedronGeometry(0.7), 0x8f9a99, spots(34, radius + 0.8, radius + 3), 0.25);
  scatter(new THREE.ConeGeometry(0.1, 0.4, 4), 0x5da552, spots(160, 5, radius), 0.2);
  return sun;
}
