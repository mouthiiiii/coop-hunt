import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { DT } from '../shared/rules.js';
import { Room, cleanProfile } from './game.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alikes such as 0/O and 1/I
const MAX_ROOMS = 50;

export function startServer({ port = 5280, host = '127.0.0.1' } = {}) {
  const rooms = new Map();

  const web = http.createServer(async (req, res) => {
    try {
      const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = path.join(DIST, url === '/' ? 'index.html' : url);
      if (!file.startsWith(DIST + path.sep)) throw new Error('outside dist');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });

  const wss = new WebSocketServer({ server: web, path: '/ws', maxPayload: 1024 });
  wss.on('connection', (ws) => {
    let room = null;
    let player = null;
    const send = (m) => ws.send(JSON.stringify(m));
    ws.on('error', () => {});
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'i' && player) { room.pushInput(player, m); return; }
      if (m.t !== 'join' || player) return;

      const code = String(m.room ?? '').trim().toUpperCase();
      if (code) {
        room = rooms.get(code);
        if (!room) return send({ t: 'err', m: '找不到這個房間，請確認代碼。' });
        if (room.full) return send({ t: 'err', m: '這個房間已經滿 4 人了。' });
      } else {
        if (rooms.size >= MAX_ROOMS) return send({ t: 'err', m: '目前房間太多，請稍後再試。' });
        let fresh;
        do fresh = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
        while (rooms.has(fresh));
        room = new Room(fresh);
        room.sockets = new Map();
        rooms.set(fresh, room);
      }
      player = room.addPlayer(cleanProfile(m));
      room.sockets.set(player.id, ws);
      send({ t: 'in', id: player.id, room: room.code });
    });
    ws.on('close', () => {
      if (!player) return;
      room.removePlayer(player.id);
      room.sockets.delete(player.id);
      if (!room.players.size) rooms.delete(room.code);
    });
  });

  // Fixed 30 Hz simulation, snapshots at 15 Hz. Timers drift, so catch up by elapsed time.
  let last = performance.now();
  let lag = 0;
  let n = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    lag = Math.min(lag + (now - last) / 1000, 0.25);
    last = now;
    while (lag >= DT) {
      lag -= DT;
      n++;
      for (const room of rooms.values()) {
        room.tick();
        if (n % 2) continue;
        for (const [id, snap] of room.snapshots()) {
          const ws = room.sockets.get(id);
          if (ws?.readyState === 1) ws.send(JSON.stringify(snap));
        }
      }
    }
  }, 10);

  return new Promise((resolve, reject) => {
    web.once('error', reject);
    wss.on('error', reject);
    web.listen(port, host, () => resolve({
      port: web.address().port,
      rooms,
      close: () => new Promise((done) => {
        clearInterval(loop);
        for (const c of wss.clients) c.terminate();
        wss.close(() => web.close(done));
      }),
    }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const lan = process.argv.includes('--lan');
  try {
    const { port } = await startServer({
      port: Number(process.env.PORT) || 5280,
      host: lan ? '0.0.0.0' : '127.0.0.1',
    });
    console.log(`遊戲已啟動: http://localhost:${port}`);
    if (lan) {
      for (const n of Object.values(os.networkInterfaces()).flat()) {
        if (n.family === 'IPv4' && !n.internal) console.log(`同一個網路的朋友: http://${n.address}:${port}`);
      }
    }
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? '遊戲可能已經在執行了(連接埠被使用中)。' : e);
    process.exit(1);
  }
}
