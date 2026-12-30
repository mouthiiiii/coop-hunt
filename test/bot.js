// A simple teammate for trying co-op alone: npm run bot -- <room code>
import WebSocket from 'ws';
import { pathToFileURL } from 'node:url';
import { decide } from '../shared/bot.js';

export function startBot({ url, room, name = '機器人隊友', skill = 'heal', color = 0x47c97e }) {
  const ws = new WebSocket(url);
  const bot = { ws, id: 0, room: '', snap: null, error: null };
  let q = 0;
  let timer;
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', room, name, skill, color })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'err') { bot.error = m.m; ws.close(); }
    if (m.t === 'in') {
      bot.id = m.id; bot.room = m.room;
      timer = setInterval(act, 1000 / 30);
    }
    if (m.t === 's') bot.snap = m;
  });
  ws.on('close', () => clearInterval(timer));
  ws.on('error', (e) => { bot.error = e.message; });

  function act() {
    const s = bot.snap;
    if (!s || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ t: 'i', q: ++q, ...decide(s, bot.id, skill) }));
  }
  return bot;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const room = process.argv[2];
  if (!room) { console.error('用法: npm run bot -- 房間代碼'); process.exit(1); }
  const bot = startBot({ url: 'ws://127.0.0.1:5280/ws', room });
  bot.ws.on('close', () => { if (bot.error) console.error(bot.error); process.exit(); });
}
