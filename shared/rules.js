// Movement and cooldown rules. The server and the browser run this same code, so
// the browser can predict its own player and the server stays the authority.
export const DT = 1 / 30;
export const ARENA = 26;
export const MAX_PLAYERS = 4;
export const MAX_HP = 100;

export const SPEED = 6;
export const ROLL_SPEED = 15;
export const ROLL_TIME = 0.22;
export const ROLL_CD = 1;

export const ATTACK = { cd: 0.42, swing: 0.25, range: 2.8, halfArc: 1.0, dmg: 18, knock: 5 };
export const SKILLS = {
  spin: { name: '旋風斬', cd: 5, radius: 4.5, dmg: 40, knock: 13 },
  heal: { name: '治癒圈', cd: 8, radius: 6, heal: 40 },
};
export const COLORS = [0x4f8cff, 0xff7a59, 0x47c97e, 0xc77dff];
export const MOB = { hp: 60, speed: 3.1, range: 1.7, windup: 0.6, rest: 0.9, dmg: 12, sight: 14 };

export function newBody(x, z) {
  return { x, z, yaw: 0, rx: 0, rz: 0, roll: 0, rollCd: 0, atkCd: 0, swing: 0, skillCd: 0, down: false };
}

export function clampToArena(o) {
  const d = Math.hypot(o.x, o.z);
  if (d > ARENA) { o.x *= ARENA / d; o.z *= ARENA / d; }
}

// Advances one player by one input. Returns 'attack', 'skill' or null.
export function stepBody(b, input, skill) {
  for (const k of ['rollCd', 'atkCd', 'swing', 'skillCd']) b[k] = Math.max(0, b[k] - DT);
  if (b.down) { b.roll = 0; return null; }
  b.yaw = input.yaw;

  let { mx, mz } = input;
  const len = Math.hypot(mx, mz);
  if (len > 1) { mx /= len; mz /= len; }

  if (b.roll <= 0 && input.roll && b.rollCd <= 0) {
    b.roll = ROLL_TIME;
    b.rollCd = ROLL_CD;
    b.rx = len > 0.1 ? mx / Math.hypot(mx, mz) : Math.sin(b.yaw);
    b.rz = len > 0.1 ? mz / Math.hypot(mx, mz) : Math.cos(b.yaw);
  }
  if (b.roll > 0) {
    b.roll = Math.max(0, b.roll - DT);
    b.x += b.rx * ROLL_SPEED * DT;
    b.z += b.rz * ROLL_SPEED * DT;
    clampToArena(b);
    return null;
  }

  const speed = SPEED * (b.swing > 0 ? 0.45 : 1);
  b.x += mx * speed * DT;
  b.z += mz * speed * DT;
  clampToArena(b);

  if (input.skill && b.skillCd <= 0) { b.skillCd = SKILLS[skill].cd; return 'skill'; }
  if (input.atk && b.atkCd <= 0) { b.atkCd = ATTACK.cd; b.swing = ATTACK.swing; return 'attack'; }
  return null;
}
