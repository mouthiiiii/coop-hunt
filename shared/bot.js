// 機器人隊友的判斷：先救倒地的人，再撿素材，最後找最近的怪。
// test/bot.js（連線用）和 client/demo.js（展示模式）共用。
export function decide(s, id, skill) {
  const me = s.you;
  const by = (list) => list.map((o) => ({ o, d: Math.hypot(o.x - me.x, o.z - me.z) })).sort((a, b) => a.d - b.d)[0];
  const fallen = by(s.ps.filter((p) => p.d && p.id !== id));
  const mob = by(s.ms);
  const goal = fallen ?? by(s.dr) ?? mob;
  const stop = fallen ? 1 : goal === mob ? 1.8 : 0.3;
  const move = goal && goal.d > stop;
  const hurt = s.ps.some((p) => !p.d && p.hp < 60);
  return {
    x: move ? (goal.o.x - me.x) / goal.d : 0,
    z: move ? (goal.o.z - me.z) / goal.d : 0,
    y: mob ? Math.atan2(mob.o.x - me.x, mob.o.z - me.z) : 0,
    a: mob && mob.d < 2.6 ? 1 : 0,
    s: skill === 'heal' ? (hurt ? 1 : 0) : (mob && mob.d < 3.5 ? 1 : 0),
    r: 0,
  };
}
