/**
 * Chessy website server: serves public/ and the chess rules library, and
 * relays moves for online rooms.
 */
const express = require('express');
const http = require('http');
const socketIO = require('socket.io');
const path = require('path');
const { Chess } = require('chess.js');

const app = express();
const server = http.createServer(app);
const io = socketIO(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

// Render asks this to know the new version is up before it sends visitors to it
app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

// Every file the site is made of, so the service worker can keep them all for offline use
const fs = require('fs');
const listFiles = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? listFiles(path.join(dir, entry.name), `${base}/${entry.name}`) : [`${base}/${entry.name}`]);
let precache = null;
app.get('/precache.json', (req, res) => {
    precache ??= ['/', '/vendor/chess.js', ...listFiles(path.join(__dirname, 'public')).filter(file => file !== '/sw.js')];
    res.json(precache);
});

// Script errors from the pages, so a broken drill shows up in the server log without anyone having to say.
// Only the message, the file and the page are kept (no user data), and at most 30 a minute are logged.
let reported = 0;
setInterval(() => { reported = 0; }, 60000).unref();
app.post('/api/error', express.json({ limit: '2kb', type: () => true }), (req, res) => {
    const cut = (value, n) => String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, n);
    if (reported++ < 30 && req.body && typeof req.body === 'object') {
        const { message, source, line, page } = req.body;
        console.warn(`[page error] ${cut(message, 300)} at ${cut(source, 200)}:${cut(line, 8)} on ${cut(page, 100)}`);
    }
    res.status(204).end();
});

// Only public/ is served: the server's own files stay private
app.use(express.static(path.join(__dirname, 'public')));
// require.resolve finds the library wherever npm put it
const rules = path.join(path.dirname(require.resolve('chess.js')), '..', 'esm', 'chess.js');
app.get('/vendor/chess.js', (req, res) => res.sendFile(rules));


// Lichess blog feeds. Lichess does not allow other sites to read them from the browser, so the server
// fetches the two feeds (and nothing else) and keeps a copy for fifteen minutes.
const BLOGS = {
    official: 'https://lichess.org/@/Lichess/blog.atom',
    community: 'https://lichess.org/blog/community.atom',
};
const blogCache = new Map();
app.get('/api/blog/:source', async (req, res) => {
    const url = BLOGS[req.params.source];
    if (!url) return res.status(404).json({ error: 'Unknown blog' });
    const cached = blogCache.get(url);
    if (cached && Date.now() - cached.at < 15 * 60 * 1000) return res.type('application/atom+xml').send(cached.text);
    try {
        const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error(`Lichess answered ${response.status}`);
        const text = (await response.text()).slice(0, 2_000_000);
        blogCache.set(url, { text, at: Date.now() });
        res.type('application/atom+xml').send(text);
    } catch (error) {
        if (cached) return res.type('application/atom+xml').send(cached.text); // an old copy beats nothing
        res.status(502).json({ error: 'Could not reach the Lichess blog.' });
    }
});

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString(), rooms: rooms.size });
});

// Game rooms storage
const rooms = new Map();

// Generate random room code
function generateRoomCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
}

// Socket.io connection handling
io.on('connection', (socket) => {
    console.log('🎮 Player connected:', socket.id);

    // Create new game room
    socket.on('create-room', (playerName) => {
        const roomCode = generateRoomCode();
        const room = {
            code: roomCode,
            players: [{
                id: socket.id,
                name: playerName || 'Player 1',
                color: 'white'
            }],
            game: new Chess(),
            spectators: [],
            createdAt: Date.now()
        };

        rooms.set(roomCode, room);
        socket.join(roomCode);

        console.log(`🏰 Room created: ${roomCode}`);
        socket.emit('room-created', {
            roomCode,
            color: 'white',
            fen: room.game.fen()
        });
    });

    // Join existing room
    socket.on('join-room', ({ roomCode, playerName }) => {
        const room = rooms.get(roomCode);

        if (!room) {
            socket.emit('error', { message: 'Room not found' });
            return;
        }

        if (room.players.length >= 2) {
            // Join as spectator
            room.spectators.push({
                id: socket.id,
                name: playerName || 'Spectator'
            });
            socket.join(roomCode);
            socket.emit('joined-as-spectator', {
                roomCode,
                fen: room.game.fen()
            });
            console.log(`👁️ Spectator joined room: ${roomCode}`);
        } else {
            // Join as player
            room.players.push({
                id: socket.id,
                name: playerName || 'Player 2',
                color: 'black'
            });
            socket.join(roomCode);

            console.log(`🎮 Player joined room: ${roomCode}`);

            // Notify both players
            io.to(roomCode).emit('game-start', {
                white: room.players[0],
                black: room.players[1],
                fen: room.game.fen()
            });
        }
    });

    // Handle move
    socket.on('move', ({ roomCode, move }) => {
        const room = rooms.get(roomCode);

        if (!room) {
            socket.emit('error', { message: 'Room not found' });
            return;
        }

        // Validate it's the player's turn
        const player = room.players.find(p => p.id === socket.id);
        if (!player) {
            socket.emit('error', { message: 'You are not a player in this game' });
            return;
        }

        const currentTurn = room.game.turn() === 'w' ? 'white' : 'black';
        if (player.color !== currentTurn) {
            socket.emit('error', { message: 'Not your turn' });
            return;
        }

        // Make move
        try {
            const result = room.game.move(move);
            if (result) {
                // Broadcast move to all in room
                io.to(roomCode).emit('move-made', {
                    move: result,
                    fen: room.game.fen(),
                    turn: room.game.turn(),
                    isCheck: room.game.isCheck(),
                    isCheckmate: room.game.isCheckmate(),
                    isStalemate: room.game.isStalemate(),
                    isDraw: room.game.isDraw()
                });

                console.log(`♟️ Move in ${roomCode}: ${result.san}`);

                // Check game over
                if (room.game.isGameOver()) {
                    let result = 'draw';
                    if (room.game.isCheckmate()) {
                        result = room.game.turn() === 'w' ? 'black-wins' : 'white-wins';
                    }
                    io.to(roomCode).emit('game-over', { result });
                    console.log(`🏁 Game over in ${roomCode}: ${result}`);
                }
            }
        } catch (error) {
            socket.emit('error', { message: 'Invalid move' });
        }
    });

    // Chat message
    socket.on('chat-message', ({ roomCode, message }) => {
        const room = rooms.get(roomCode);
        if (room) {
            const player = room.players.find(p => p.id === socket.id) ||
                room.spectators.find(s => s.id === socket.id);
            if (player) {
                io.to(roomCode).emit('chat-message', {
                    sender: player.name,
                    message,
                    timestamp: Date.now()
                });
            }
        }
    });

    // Get room list
    socket.on('get-rooms', () => {
        const roomList = Array.from(rooms.values()).map(room => ({
            code: room.code,
            players: room.players.length,
            spectators: room.spectators.length,
            createdAt: room.createdAt
        }));
        socket.emit('room-list', roomList);
    });

    // Disconnect
    socket.on('disconnect', () => {
        console.log('👋 Player disconnected:', socket.id);

        // Remove player from rooms
        rooms.forEach((room, code) => {
            const playerIndex = room.players.findIndex(p => p.id === socket.id);
            if (playerIndex !== -1) {
                room.players.splice(playerIndex, 1);
                io.to(code).emit('player-disconnected', {
                    message: 'Opponent disconnected'
                });

                // Delete room if empty
                if (room.players.length === 0) {
                    rooms.delete(code);
                    console.log(`🗑️ Room deleted: ${code}`);
                }
            }

            // Remove spectator
            const spectatorIndex = room.spectators.findIndex(s => s.id === socket.id);
            if (spectatorIndex !== -1) {
                room.spectators.splice(spectatorIndex, 1);
            }
        });
    });
});

// Start server
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

server.listen(PORT, HOST, () => {
    console.log('🏰 ChessyCom Server Started!');
    console.log(`📡 Server running on http://localhost:${PORT}`);
    console.log(`🎮 Open http://localhost:${PORT} in your browser`);
    console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log('');
    if (process.env.NODE_ENV !== 'production') {
        console.log('🌐 To play with friends on same network:');
        console.log(`   1. Find your local IP (ipconfig on Windows)`);
        console.log(`   2. Share: http://YOUR_IP:${PORT}`);
        console.log('');
    }
});

// Cleanup old rooms (every 1 hour)
const oneHour = 60 * 60 * 1000;
setInterval(() => {
    const now = Date.now();

    rooms.forEach((room, code) => {
        if (now - room.createdAt > oneHour && room.players.length === 0) {
            rooms.delete(code);
            console.log(`🗑️ Cleaned up old room: ${code}`);
        }
    });
}, oneHour);
