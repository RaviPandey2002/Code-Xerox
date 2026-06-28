const express = require('express');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const httpServer = require("http").createServer(app);
const io = require("socket.io")(httpServer);
//const { createClient } = require('redis');
//const redisAdapter = require('@socket.io/redis-adapter');

const { ExpressPeerServer } = require("peer");
const peerServer = ExpressPeerServer(httpServer, {
  debug: true,
});

app.use("/peerjs", peerServer);

// API: generate a new room ID (used by the landing page CTA)
app.get('/api/new-room', (req, res) => {
    res.json({ id: uuidv4() });
});

// const pubClient = createClient({
//     host: process.env.REDIS_ENDPOINT || 'localhost',
//     port: process.env.REDIS_PORT || 6379
// });


// if (process.env.REDIS_PASSWORD) {
//     pubClient.auth(process.env.REDIS_PASSWORD);
// }


// const subClient = pubClient.duplicate();
// io.adapter(redisAdapter(pubClient, subClient));

// //beware
// app.use('/public', express.static('../public'));

// Define paths for Express Config
const publicDirectoryPath = path.join(__dirname,'../public')
 
//Setup static directory to serve
app.use('/public', express.static(publicDirectoryPath))

// Root: serve the landing/lobby SPA (no redirect)
app.get('/', (req, res) => {
    const fileDirectory = path.join(__dirname,'../');
    res.sendFile('index.html', { root: fileDirectory }, (err) => {
        if (err) { console.error(err); res.status(500).end(); }
    });
});

// Any room URL: serve the SPA shell
app.get('/:id', (req, res) => {
    const fileDirectory = path.join(__dirname,'../');
    res.sendFile('index.html', { root: fileDirectory }, (err) => {
        if (err) {
            console.error(err);
            res.status(500).end();
        }
    });
});


io.on("connection", socket => {
    console.log('socket connected..', socket.id);

    socket.on('content_change', (data) => {
        const room = data.documentId;
        socket.to(room).emit('content_change', data.changes);
    });

    socket.on('register', function (data) {
        const room = data.documentId;
        socket.nickname = data.handle;
        socket.join(room);
        let members = [];
        for (const clientId of io.sockets.adapter.rooms.get(room)) {
            members.push({
                id: clientId,
                name: io.sockets.sockets.get(clientId).nickname
            });
        }
        console.log(members);
        io.in(room).emit('members', members);
        socket.to(room).emit('register', { id: socket.id, name: data.handle });
    });

    socket.on("join-room", (roomId, userId) => {
        // Socket is already in the room from the 'register' event.
        // Just notify the other peers in the room about the new video peer id.
        socket.to(roomId).emit("user-connected", userId);
    });

    socket.on("message", (data) => {
        io.to(data.id).emit("createMessage", data.message, data.name);
    });

    socket.on('disconnect', () => {
        // Notify every room this socket was in
        socket.rooms.forEach(room => {
            socket.to(room).emit('user_left', { id: socket.id });
        });
    });
});


const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () =>{
    console.log('Server is up on port ' + PORT);
});