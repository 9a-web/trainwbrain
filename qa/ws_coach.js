// Listen on the coach's personal WS room while a client finishes a workout.
// Verifies what the coach receives in realtime (and how fast).
const WebSocket = require('/tmp/qa/node_modules/ws');
const COACH_TG = '953488276686';
const TOKEN = process.env.QA_COACH_TOKEN || 'QA_mx6r205z';

const url = `wss://trainwbrain.ru/api/ws?token=${encodeURIComponent(TOKEN)}`;
const ws = new WebSocket(url, { rejectUnauthorized: false, headers: { Host: 'trainwbrain.ru' } });
const t0 = Date.now();
const events = [];

ws.on('open', () => {
  console.log('[ws] open in', Date.now() - t0, 'ms');
  ws.send(JSON.stringify({ type: 'ping' }));
});
ws.on('message', (raw) => {
  const s = raw.toString();
  let m; try { m = JSON.parse(s); } catch { m = { raw: s }; }
  events.push({ at: Date.now() - t0, type: m.type, room: m.room, payloadKeys: m.payload ? Object.keys(m.payload) : [] });
  console.log('[' + (Date.now() - t0) + 'ms]', m.type, m.room || '', JSON.stringify(m.payload || {}).slice(0, 300));
});
ws.on('error', (e) => console.error('[ws] error', e.message));
ws.on('close', (c, r) => console.log('[ws] close', c, String(r)));

setTimeout(() => { console.log('--- events:', events.length); ws.close(); process.exit(0); }, Number(process.env.WAIT_MS || 90000));
