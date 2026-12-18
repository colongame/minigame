const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

function generateRoomCode(rooms) {
  let code;
  do {
    code = Math.floor(1000 + Math.random() * 9000).toString();
  } while (rooms[code]);
  return code;
}

// 1. ハニードロップ (/honey)
const honeyIo = io.of('/honey');
const honeyRooms = {};

honeyIo.on('connection', (socket) => {
  let currentRoomId = null;

  socket.on('joinRandom', ({ name, color }) => {
    let target = Object.values(honeyRooms).find(
      r => !r.isPrivate && r.state === 'waiting' && Object.keys(r.players).length < 8
    );
    if (!target) {
      const id = 'pub_' + Date.now();
      target = honeyRooms[id] = { id, isPrivate: false, state: 'waiting', players: {}, brokenTiles: new Set() };
    }
    joinHoney(socket, target.id, name, color);
  });

  socket.on('createPrivate', ({ name, color }) => {
    const code = generateRoomCode(honeyRooms);
    honeyRooms[code] = { id: code, isPrivate: true, state: 'waiting', players: {}, brokenTiles: new Set() };
    joinHoney(socket, code, name, color);
  });

  socket.on('joinPrivate', ({ roomId, name, color }) => {
    const room = honeyRooms[roomId];
    if (!room) return socket.emit('errorMsg', '部屋が見つかりません');
    if (room.state !== 'waiting') return socket.emit('errorMsg', 'すでに開始しています');
    if (Object.keys(room.players).length >= 8) return socket.emit('errorMsg', '満員です');
    joinHoney(socket, roomId, name, color);
  });

  function joinHoney(socket, roomId, name, color) {
    currentRoomId = roomId;
    socket.join(roomId);
    const room = honeyRooms[roomId];
    const index = Object.keys(room.players).length;
    const angle = (index / 8) * Math.PI * 2;
    room.players[socket.id] = {
      id: socket.id, name: name || 'Player', color: color || '#ff5555',
      x: Math.cos(angle) * 4, y: 12, z: Math.sin(angle) * 4, ry: 0, alive: true
    };
    socket.emit('joinedRoom', { roomId: room.id, isPrivate: room.isPrivate, isHost: index === 0, players: room.players });
    socket.to(roomId).emit('playerJoined', room.players[socket.id]);
  }

  socket.on('startGame', () => {
    const room = honeyRooms[currentRoomId];
    if (!room || room.state !== 'waiting') return;
    room.state = 'playing';
    room.brokenTiles.clear();
    honeyIo.to(currentRoomId).emit('gameStarted');
  });

  socket.on('move', (data) => {
    const room = honeyRooms[currentRoomId];
    if (!room || !room.players[socket.id]) return;
    Object.assign(room.players[socket.id], data);
    socket.to(currentRoomId).emit('playerMoved', { id: socket.id, ...data });
  });

  socket.on('stepTile', (tileId) => {
    const room = honeyRooms[currentRoomId];
    if (!room || room.state !== 'playing') return;
    if (!room.brokenTiles.has(tileId)) {
      room.brokenTiles.add(tileId);
      honeyIo.to(currentRoomId).emit('tileBroken', tileId);
    }
  });

  socket.on('eliminated', () => {
    const room = honeyRooms[currentRoomId];
    if (!room || !room.players[socket.id]) return;
    room.players[socket.id].alive = false;
    honeyIo.to(currentRoomId).emit('playerEliminated', socket.id);

    const alive = Object.values(room.players).filter(p => p.alive);
    if (alive.length <= 1 && Object.keys(room.players).length > 1) {
      const winner = alive[0] ? alive[0].name : 'なし';
      const winnerId = alive[0] ? alive[0].id : null;
      honeyIo.to(currentRoomId).emit('gameOver', { winner, winnerId });
      room.state = 'waiting';
      Object.values(room.players).forEach(p => { p.alive = true; p.y = 12; });
    }
  });

  socket.on('disconnect', () => {
    if (!currentRoomId || !honeyRooms[currentRoomId]) return;
    delete honeyRooms[currentRoomId].players[socket.id];
    honeyIo.to(currentRoomId).emit('playerLeft', socket.id);
    if (Object.keys(honeyRooms[currentRoomId].players).length === 0) delete honeyRooms[currentRoomId];
  });
});

// 2. Memeインク塗りバトル (/splat)
const splatIo = io.of('/splat');
const splatRooms = {};
const SPLAT_PALETTE = ['#ff2a85', '#00e5ff', '#aeea00', '#ff9100', '#d500f9', '#ffea00', '#00e676', '#ff3d00'];

splatIo.on('connection', (socket) => {
  let currentRoomId = null;

  socket.on('joinRandom', ({ name, meme }) => {
    let target = Object.values(splatRooms).find(
      r => !r.isPrivate && r.state === 'waiting' && Object.keys(r.players).length < 8
    );
    if (!target) {
      const id = 'pub_' + Date.now();
      target = splatRooms[id] = { id, isPrivate: false, state: 'waiting', players: {}, grid: new Array(2500).fill(null), timer: null };
    }
    joinSplat(socket, target.id, name, meme);
  });

  socket.on('createPrivate', ({ name, meme }) => {
    const code = generateRoomCode(splatRooms);
    splatRooms[code] = { id: code, isPrivate: true, state: 'waiting', players: {}, grid: new Array(2500).fill(null), timer: null };
    joinSplat(socket, code, name, meme);
  });

  socket.on('joinPrivate', ({ roomId, name, meme }) => {
    const room = splatRooms[roomId];
    if (!room) return socket.emit('errorMsg', '部屋が見つかりません');
    if (room.state !== 'waiting') return socket.emit('errorMsg', 'すでに試合中です');
    if (Object.keys(room.players).length >= 8) return socket.emit('errorMsg', '満員です');
    joinSplat(socket, roomId, name, meme);
  });

  function joinSplat(socket, roomId, name, meme) {
    currentRoomId = roomId;
    socket.join(roomId);
    const room = splatRooms[roomId];
    const index = Object.keys(room.players).length;
    const angle = (index / 8) * Math.PI * 2;
    room.players[socket.id] = {
      id: socket.id, name: name || 'Player', meme: meme || 'doge',
      color: SPLAT_PALETTE[index % SPLAT_PALETTE.length],
      x: Math.cos(angle) * 10, z: Math.sin(angle) * 10, ry: 0
    };
    socket.emit('joinedRoom', { roomId: room.id, isPrivate: room.isPrivate, isHost: index === 0, players: room.players });
    socket.to(roomId).emit('playerJoined', room.players[socket.id]);
  }

  socket.on('startGame', () => {
    const room = splatRooms[currentRoomId];
    if (!room || room.state !== 'waiting') return;
    room.state = 'playing';
    room.grid.fill(null);
    splatIo.to(currentRoomId).emit('gameStarted', { duration: 60 });

    room.timer = setTimeout(() => {
      if (!splatRooms[currentRoomId]) return;
      const counts = {};
      Object.keys(room.players).forEach(id => counts[id] = 0);
      room.grid.forEach(ownerId => { if (ownerId && counts[ownerId] !== undefined) counts[ownerId]++; });

      const ranking = Object.values(room.players).map(p => ({
        id: p.id, name: p.name, color: p.color,
        percent: Number(((counts[p.id] / 2500) * 100).toFixed(1))
      })).sort((a, b) => b.percent - a.percent);

      splatIo.to(currentRoomId).emit('gameOver', { ranking });
      room.state = 'waiting';
    }, 60000);
  });

  socket.on('move', (data) => {
    const room = splatRooms[currentRoomId];
    if (!room || !room.players[socket.id]) return;
    Object.assign(room.players[socket.id], data);
    socket.to(currentRoomId).emit('playerMoved', { id: socket.id, ...data });
  });

  socket.on('paint', ({ x, z, radius }) => {
    const room = splatRooms[currentRoomId];
    if (!room || room.state !== 'playing' || !room.players[socket.id]) return;
    const gx = Math.floor(((x + 25) / 50) * 50);
    const gz = Math.floor(((z + 25) / 50) * 50);
    const rCells = Math.ceil((radius / 50) * 50);
    for (let dz = -rCells; dz <= rCells; dz++) {
      for (let dx = -rCells; dx <= rCells; dx++) {
        if (dx * dx + dz * dz <= rCells * rCells) {
          const nx = gx + dx, nz = gz + dz;
          if (nx >= 0 && nx < 50 && nz >= 0 && nz < 50) room.grid[nz * 50 + nx] = socket.id;
        }
      }
    }
    splatIo.to(currentRoomId).emit('inkSplatted', { x, z, radius, color: room.players[socket.id].color });
  });

  socket.on('disconnect', () => {
    if (!currentRoomId || !splatRooms[currentRoomId]) return;
    delete splatRooms[currentRoomId].players[socket.id];
    splatIo.to(currentRoomId).emit('playerLeft', socket.id);
    if (Object.keys(splatRooms[currentRoomId].players).length === 0) {
      clearTimeout(splatRooms[currentRoomId].timer);
      delete splatRooms[currentRoomId];
    }
  });
});

// 3. 3D奥スクロール・ランナー (/runner)
const runnerIo = io.of('/runner');
const runnerRooms = {};

runnerIo.on('connection', (socket) => {
  let currentRoomId = null;

  socket.on('joinRandom', ({ name, meme }) => {
    let target = Object.values(runnerRooms).find(
      r => !r.isPrivate && r.state === 'waiting' && Object.keys(r.players).length < 8
    );
    if (!target) {
      const id = 'pub_' + Date.now();
      target = runnerRooms[id] = { id, isPrivate: false, state: 'waiting', players: {}, seed: 0 };
    }
    joinRunner(socket, target.id, name, meme);
  });

  socket.on('createPrivate', ({ name, meme }) => {
    const code = generateRoomCode(runnerRooms);
    runnerRooms[code] = { id: code, isPrivate: true, state: 'waiting', players: {}, seed: 0 };
    joinRunner(socket, code, name, meme);
  });

  socket.on('joinPrivate', ({ roomId, name, meme }) => {
    const room = runnerRooms[roomId];
    if (!room) return socket.emit('errorMsg', '部屋が見つかりません');
    if (room.state !== 'waiting') return socket.emit('errorMsg', 'すでに開始しています');
    if (Object.keys(room.players).length >= 8) return socket.emit('errorMsg', '満員です');
    joinRunner(socket, roomId, name, meme);
  });

  function joinRunner(socket, roomId, name, meme) {
    currentRoomId = roomId;
    socket.join(roomId);
    const room = runnerRooms[roomId];
    const index = Object.keys(room.players).length;
    room.players[socket.id] = { id: socket.id, name: name || 'Runner', meme: meme || 'doge', lane: 0, y: 0.6, distance: 0, alive: true };
    socket.emit('joinedRoom', { roomId: room.id, isPrivate: room.isPrivate, isHost: index === 0, players: room.players });
    socket.to(roomId).emit('playerJoined', room.players[socket.id]);
  }

  socket.on('startGame', () => {
    const room = runnerRooms[currentRoomId];
    if (!room || room.state !== 'waiting') return;
    room.state = 'playing';
    room.seed = Math.floor(Math.random() * 1000000);
    Object.values(room.players).forEach(p => { p.alive = true; p.distance = 0; p.lane = 0; });
    runnerIo.to(currentRoomId).emit('gameStarted', { seed: room.seed });
  });

  socket.on('updateProgress', (data) => {
    const room = runnerRooms[currentRoomId];
    if (!room || !room.players[socket.id]) return;
    Object.assign(room.players[socket.id], data);
    socket.to(currentRoomId).emit('playerUpdated', { id: socket.id, ...data });
  });

  socket.on('crashed', ({ distance }) => {
    const room = runnerRooms[currentRoomId];
    if (!room || !room.players[socket.id]) return;
    room.players[socket.id].alive = false;
    room.players[socket.id].distance = distance;
    runnerIo.to(currentRoomId).emit('playerCrashed', { id: socket.id, distance });

    const alive = Object.values(room.players).filter(p => p.alive);
    if (alive.length === 0) {
      const ranking = Object.values(room.players)
        .map(p => ({ id: p.id, name: p.name, distance: Math.floor(p.distance) }))
        .sort((a, b) => b.distance - a.distance);
      runnerIo.to(currentRoomId).emit('gameOver', { ranking });
      room.state = 'waiting';
    }
  });

  socket.on('disconnect', () => {
    if (!currentRoomId || !runnerRooms[currentRoomId]) return;
    delete runnerRooms[currentRoomId].players[socket.id];
    runnerIo.to(currentRoomId).emit('playerLeft', socket.id);
    if (Object.keys(runnerRooms[currentRoomId].players).length === 0) delete runnerRooms[currentRoomId];
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`All-in-One Server running on port ${PORT}`));
