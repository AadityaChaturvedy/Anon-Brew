const express = require('express');
const http = require('http');
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

let users = {}; // { username: socketId }
let connections = {}; // { socketId1: socketId2 }

io.on('connection', (socket) => {
    console.log(`User connected: ${socket.id}`);

    socket.on('register-user', (username, callback) => {
        if (users[username] || username.length < 3) {
            return callback({ success: false, message: 'Username is invalid or already taken.' });
        }
        users[username] = socket.id;
        socket.username = username;
        console.log(`User registered: ${username} with ID ${socket.id}`);
        callback({ success: true });
    });

    socket.on('initiate-connection', (targetUsername, callback) => {
        const targetSocketId = users[targetUsername];
        if (!targetSocketId || targetSocketId === socket.id) {
            return callback({ success: false, message: 'User not found or you cannot connect to yourself.' });
        }
        if (Object.values(connections).includes(targetSocketId)) {
            return callback({ success: false, message: 'User is currently in another chat.' });
        }
        io.to(targetSocketId).emit('connection-request', { from: socket.username });
        callback({ success: true });
    });
    
    socket.on('accept-connection', (targetUsername) => {
        const callerSocketId = users[targetUsername];
        if (!callerSocketId) return;
        connections[socket.id] = callerSocketId;
        connections[callerSocketId] = socket.id;
        io.to(callerSocketId).emit('connection-accepted', { with: socket.username });
        io.to(socket.id).emit('connection-accepted', { with: targetUsername });
        console.log(`Connection accepted between ${socket.username} and ${targetUsername}`);
    });

    // --- NEW: Relay typing indicators ---
    socket.on('typing-status', (status) => {
        const partnerSocketId = connections[socket.id];
        if (partnerSocketId) {
            io.to(partnerSocketId).emit('partner-typing-status', status);
        }
    });

    socket.on('webrtc-offer', ({ offer, to }) => {
        const targetSocketId = users[to];
        if (targetSocketId) io.to(targetSocketId).emit('webrtc-offer', { offer, from: socket.username });
    });

    socket.on('webrtc-answer', ({ answer, to }) => {
        const targetSocketId = users[to];
        if (targetSocketId) io.to(targetSocketId).emit('webrtc-answer', { answer, from: socket.username });
    });

    socket.on('webrtc-ice-candidate', ({ candidate, to }) => {
        const targetSocketId = users[to];
        if (targetSocketId) io.to(targetSocketId).emit('webrtc-ice-candidate', { candidate, from: socket.username });
    });

    const cleanupConnection = () => {
        if (socket.username && users[socket.username]) {
            console.log(`User disconnected: ${socket.username}`);
            const partnerSocketId = connections[socket.id];
            if (partnerSocketId) {
                io.to(partnerSocketId).emit('partner-disconnected');
                delete connections[partnerSocketId];
            }
            delete connections[socket.id];
            delete users[socket.username];
        }
    };
    
    socket.on('disconnect-chat', cleanupConnection);
    socket.on('disconnect', cleanupConnection);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🚀 Server is running on port ${PORT}`));