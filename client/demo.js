// 展示模式：把伺服器的 Room 直接放在瀏覽器裡跑，並加一個機器人隊友。
// 介面和 WebSocket 相同，所以 main.js 不用知道對面是真伺服器還是這裡。
import { DT, COLORS } from '../shared/rules.js';
import { Room, cleanProfile } from '../server/game.js';
import { decide } from '../shared/bot.js';

export class DemoSocket {
  constructor() {
    this.readyState = 0;
    this.room = new Room('DEMO');
    this.timer = 0;
    setTimeout(() => { this.readyState = 1; this.onopen?.(); });
  }

  send(raw) {
    const m = JSON.parse(raw);
    if (m.t === 'i') { this.room.pushInput(this.player, m); return; }
    if (m.t !== 'join' || this.player) return;
    const profile = cleanProfile(m);
    this.player = this.room.addPlayer(profile);
    const skill = profile.skill === 'heal' ? 'spin' : 'heal'; // 隊友帶另一個技能，兩種都看得到
    this.bot = this.room.addPlayer({ name: '機器人隊友', color: COLORS.find((c) => c !== profile.color), skill });
    this.emit({ t: 'in', id: this.player.id, room: this.room.code });
    this.start();
  }

  close() {
    clearInterval(this.timer);
    this.readyState = 3;
    this.onclose?.();
  }

  emit(m) { this.onmessage?.({ data: JSON.stringify(m) }); }

  start() {
    let last = performance.now();
    let lag = 0;
    let n = 0;
    let q = 0;
    let view = null;
    this.timer = setInterval(() => {
      const now = performance.now();
      lag = Math.min(lag + (now - last) / 1000, 0.25);
      last = now;
      while (lag >= DT) {
        lag -= DT;
        if (view) this.room.pushInput(this.bot, { q: ++q, ...decide(view, this.bot.id, this.bot.skill) });
        this.room.tick();
        if (++n % 2) continue;
        for (const [id, snap] of this.room.snapshots()) {
          if (id === this.bot.id) view = snap;
          else this.emit(snap);
        }
      }
    }, 10);
  }
}
