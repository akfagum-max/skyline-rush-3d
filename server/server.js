// Skyline Rush 3D — local Wi-Fi (LAN) room server.
// Run on ONE computer on the same Wi-Fi as the players:
//   cd server && npm install && npm start
// It prints the address players type into the game's LAN box.
// No accounts, no database: rooms live in memory and vanish when
// the last player leaves. Game state is relayed, never stored.
const { WebSocketServer } = require('ws');
const os = require('os');

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 8;
const rooms = new Map(); // code -> Map<id, {ws, name, color, carIndex, host}>
let nextId = 1;

function roster(room) {
  return [...room.entries()].map(([id, p]) => ({
    id, name: p.name, color: p.color, carIndex: p.carIndex, host: p.host,
  }));
}
function broadcast(room, msg, exceptId = null) {
  const data = JSON.stringify(msg);
  for (const [id, p] of room) {
    if (id !== exceptId && p.ws.readyState === 1) p.ws.send(data);
  }
}

const wss = new WebSocketServer({ port: PORT });
wss.on('connection', (ws) => {
  let myRoom = null;
  let myId = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'create' || msg.type === 'join') {
      const code = String(msg.room || '').toUpperCase().slice(0, 6);
      if (!code) return ws.send(JSON.stringify({ type: 'error', message: 'Missing room code.' }));
      if (msg.type === 'create' && rooms.has(code)) {
        return ws.send(JSON.stringify({ type: 'error', message: 'That room code is taken — create again for a new code.' }));
      }
      if (msg.type === 'join' && !rooms.has(code)) {
        return ws.send(JSON.stringify({ type: 'error', message: 'Room not found. Check the code and that the host created it.' }));
      }
      if (!rooms.has(code)) rooms.set(code, new Map());
      const room = rooms.get(code);
      if (room.size >= MAX_PLAYERS) {
        return ws.send(JSON.stringify({ type: 'error', message: 'Room is full (8 racers).' }));
      }
      myRoom = code;
      myId = `lan-${nextId++}`;
      const host = room.size === 0;
      room.set(myId, {
        ws, host,
        name: String(msg.name || 'Racer').slice(0, 14),
        color: msg.color, carIndex: msg.carIndex | 0,
      });
      ws.send(JSON.stringify({ type: 'welcome', id: myId, host }));
      broadcast(room, { type: 'roster', players: roster(room) });
      console.log(`[${code}] ${msg.name} joined (${room.size} in room)`);
      return;
    }

    if (!myRoom || !rooms.has(myRoom)) return;
    const room = rooms.get(myRoom);
    const me = room.get(myId);
    if (!me) return;

    if (msg.type === 'start') {
      if (!me.host) return; // only the host starts the race
      broadcast(room, { type: 'start' }, myId);
    } else if (msg.type === 'state') {
      broadcast(room, { ...msg, id: myId }, myId);
    }
  });

  ws.on('close', () => {
    if (!myRoom || !rooms.has(myRoom)) return;
    const room = rooms.get(myRoom);
    const wasHost = room.get(myId)?.host;
    room.delete(myId);
    if (room.size === 0) {
      rooms.delete(myRoom);
      console.log(`[${myRoom}] room closed`);
      return;
    }
    if (wasHost) { // promote the next player so the room can still start
      const next = room.values().next().value;
      next.host = true;
    }
    broadcast(room, { type: 'roster', players: roster(room) });
  });
});

console.log(`Skyline Rush LAN server listening on port ${PORT}`);
for (const ifaces of Object.values(os.networkInterfaces())) {
  for (const iface of ifaces || []) {
    if (iface.family === 'IPv4' && !iface.internal) {
      console.log(`  Players on this Wi-Fi enter:  ws://${iface.address}:${PORT}`);
    }
  }
}
console.log('Keep this window open while racing. Ctrl+C to stop.');
