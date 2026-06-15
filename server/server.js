const WebSocket = require('ws');
const http = require('http');
const url = require('url');

const PORT = process.env.PORT || 8081;

const USER_COLORS = [
    '#e53935', '#43a047', '#1e88e5', '#fb8c00',
    '#8e24aa', '#00acc1', '#f4511e', '#3949ab',
    '#7cb342', '#c0ca33', '#6d4c41', '#546e7a'
];

class Room {
    constructor(roomId) {
        this.roomId = roomId;
        this.version = 0;
        this.notes = [];
        this.barLines = [];
        this.users = new Map();
        this.operationLog = [];
    }

    addUser(userId, ws, userName, color) {
        this.users.set(userId, {
            ws: ws,
            userName: userName,
            color: color,
            joinedAt: Date.now()
        });
    }

    removeUser(userId) {
        this.users.delete(userId);
    }

    getUser(userId) {
        return this.users.get(userId);
    }

    getUsersList() {
        var list = [];
        this.users.forEach(function(user, userId) {
            list.push({
                userId: userId,
                userName: user.userName,
                color: user.color
            });
        });
        return list;
    }

    broadcast(message, excludeUserId) {
        var data = JSON.stringify(message);
        this.users.forEach(function(user, userId) {
            if (userId !== excludeUserId && user.ws.readyState === WebSocket.OPEN) {
                try {
                    user.ws.send(data);
                } catch(e) {
                    console.error('Broadcast send error:', e);
                }
            }
        });
    }

    applyOperation(op) {
        this.version++;

        switch (op.type) {
            case 'ADD_NOTE':
                if (op.data.note) {
                    var idx = op.data.index;
                    if (idx === undefined || idx >= this.notes.length) {
                        this.notes.push(op.data.note);
                    } else {
                        this.notes.splice(Math.max(0, idx), 0, op.data.note);
                    }
                }
                break;

            case 'DELETE_NOTE':
                var noteIdx = this.notes.findIndex(function(n) { return n.id === op.data.id; });
                if (noteIdx >= 0) {
                    this.notes.splice(noteIdx, 1);
                }
                break;

            case 'UPDATE_NOTE':
                var note = this.notes.find(function(n) { return n.id === op.data.id; });
                if (note && op.data.updates) {
                    Object.assign(note, op.data.updates);
                }
                break;

            case 'MOVE_NOTE':
                var fromIdx = this.notes.findIndex(function(n) { return n.id === op.data.id; });
                if (fromIdx >= 0) {
                    var movedNote = this.notes.splice(fromIdx, 1)[0];
                    var toIdx = Math.min(op.data.toIndex, this.notes.length);
                    this.notes.splice(toIdx, 0, movedNote);
                }
                break;

            case 'ADD_BARLINE':
                if (op.data.barLine) {
                    this.barLines.push(op.data.barLine);
                    this.barLines.sort(function(a, b) { return a.position - b.position; });
                }
                break;

            case 'DELETE_BARLINE':
                var blIdx = this.barLines.findIndex(function(b) { return b.id === op.data.id; });
                if (blIdx >= 0) {
                    this.barLines.splice(blIdx, 1);
                }
                break;
        }

        if (this.operationLog.length > 100) {
            this.operationLog = this.operationLog.slice(-50);
        }
        this.operationLog.push({
            operation: op,
            version: this.version,
            timestamp: Date.now()
        });
    }

    getState() {
        return {
            notes: JSON.parse(JSON.stringify(this.notes)),
            barLines: JSON.parse(JSON.stringify(this.barLines)),
            version: this.version
        };
    }
}

class CollaborationServer {
    constructor() {
        this.rooms = new Map();
        this.server = null;
        this.wss = null;
    }

    start(port) {
        this.server = http.createServer(this._handleRequest.bind(this));
        this.wss = new WebSocket.Server({ server: this.server });

        this.wss.on('connection', this._handleConnection.bind(this));

        this.server.listen(port, function() {
            console.log('Collaboration server started on port ' + port);
        });
    }

    _handleRequest(req, res) {
        var parsedUrl = url.parse(req.url, true);

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

        if (req.method === 'OPTIONS') {
            res.writeHead(200);
            res.end();
            return;
        }

        if (parsedUrl.pathname === '/health') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                status: 'ok',
                rooms: this.rooms.size,
                totalUsers: this._getTotalUsers()
            }));
            return;
        }

        if (parsedUrl.pathname === '/rooms') {
            var roomsInfo = [];
            var self = this;
            this.rooms.forEach(function(room, roomId) {
                roomsInfo.push({
                    roomId: roomId,
                    userCount: room.users.size,
                    version: room.version,
                    noteCount: room.notes.length
                });
            });
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(roomsInfo));
            return;
        }

        res.writeHead(404);
        res.end('Not found');
    }

    _getTotalUsers() {
        var total = 0;
        this.rooms.forEach(function(room) {
            total += room.users.size;
        });
        return total;
    }

    _getRoom(roomId) {
        if (!this.rooms.has(roomId)) {
            this.rooms.set(roomId, new Room(roomId));
        }
        return this.rooms.get(roomId);
    }

    _getColorForUser(room) {
        var usedColors = new Set();
        room.users.forEach(function(user) {
            usedColors.add(user.color);
        });

        for (var i = 0; i < USER_COLORS.length; i++) {
            if (!usedColors.has(USER_COLORS[i])) {
                return USER_COLORS[i];
            }
        }
        return USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
    }

    _handleConnection(ws) {
        var self = this;
        var currentRoom = null;
        var currentUserId = null;

        ws.isAlive = true;
        ws.on('pong', function() {
            ws.isAlive = true;
        });

        ws.on('message', function(rawData) {
            var message;
            try {
                message = JSON.parse(rawData);
            } catch(e) {
                console.error('Invalid message format');
                return;
            }

            switch (message.type) {
                case 'join':
                    if (!message.roomId || !message.userId) return;

                    currentRoom = self._getRoom(message.roomId);
                    currentUserId = message.userId;

                    var color = self._getColorForUser(currentRoom);
                    var userName = message.userName || ('用户' + Math.floor(Math.random() * 1000));

                    currentRoom.addUser(currentUserId, ws, userName, color);

                    var state = currentRoom.getState();
                    ws.send(JSON.stringify({
                        type: 'welcome',
                        version: state.version,
                        notes: state.notes,
                        barLines: state.barLines,
                        userId: currentUserId,
                        color: color,
                        users: currentRoom.getUsersList()
                    }));

                    currentRoom.broadcast({
                        type: 'user_joined',
                        userId: currentUserId,
                        userName: userName,
                        color: color
                    }, currentUserId);

                    console.log('User ' + userName + ' joined room ' + message.roomId + ' (version: ' + state.version + ')');
                    break;

                case 'leave':
                    if (currentRoom && currentUserId) {
                        var leavingUser = currentRoom.getUser(currentUserId);
                        currentRoom.removeUser(currentUserId);

                        currentRoom.broadcast({
                            type: 'user_left',
                            userId: currentUserId,
                            userName: leavingUser ? leavingUser.userName : ''
                        });

                        if (currentRoom.users.size === 0) {
                            self.rooms.delete(currentRoom.roomId);
                            console.log('Room ' + currentRoom.roomId + ' is empty, removed');
                        }
                    }
                    break;

                case 'operation':
                    if (!currentRoom || !message.operation) return;

                    var op = message.operation;
                    op.userId = currentUserId;

                    var sender = currentRoom.getUser(currentUserId);
                    var clientVersion = op.version || 0;

                    if (clientVersion < currentRoom.version - 1) {
                        var recentOps = currentRoom.operationLog.filter(function(entry) {
                            return entry.version > clientVersion;
                        });

                        if (recentOps.length > 5) {
                            var latestState = currentRoom.getState();
                            ws.send(JSON.stringify({
                                type: 'conflict',
                                resolution: 'server_wins',
                                serverState: latestState,
                                message: '客户端版本过旧，已同步到最新状态'
                            }));
                            return;
                        }
                    }

                    currentRoom.applyOperation(op);

                    ws.send(JSON.stringify({
                        type: 'ack',
                        operationId: op.id,
                        adjustedVersion: currentRoom.version
                    }));

                    currentRoom.broadcast({
                        type: 'operation',
                        operation: op,
                        version: currentRoom.version
                    }, currentUserId);

                    break;

                case 'cursor':
                    if (!currentRoom || !message.noteId) return;

                    var cursorUser = currentRoom.getUser(currentUserId);
                    if (cursorUser) {
                        currentRoom.broadcast({
                            type: 'cursor',
                            userId: currentUserId,
                            noteId: message.noteId,
                            color: cursorUser.color,
                            userName: cursorUser.userName
                        }, currentUserId);
                    }
                    break;

                case 'sync_request':
                    if (!currentRoom) return;

                    var syncState = currentRoom.getState();
                    ws.send(JSON.stringify({
                        type: 'sync_response',
                        notes: syncState.notes,
                        barLines: syncState.barLines,
                        version: syncState.version
                    }));
                    break;

                case 'rename':
                    if (!currentRoom || !currentUserId) return;

                    var renameUser = currentRoom.getUser(currentUserId);
                    if (renameUser) {
                        renameUser.userName = message.userName || renameUser.userName;
                        currentRoom.broadcast({
                            type: 'user_joined',
                            userId: currentUserId,
                            userName: renameUser.userName,
                            color: renameUser.color
                        }, currentUserId);
                    }
                    break;

                case 'ping':
                    ws.send(JSON.stringify({ type: 'pong' }));
                    break;
            }
        });

        ws.on('close', function() {
            if (currentRoom && currentUserId) {
                var disconnectingUser = currentRoom.getUser(currentUserId);
                currentRoom.removeUser(currentUserId);

                currentRoom.broadcast({
                    type: 'user_left',
                    userId: currentUserId,
                    userName: disconnectingUser ? disconnectingUser.userName : ''
                });

                if (currentRoom.users.size === 0) {
                    self.rooms.delete(currentRoom.roomId);
                    console.log('Room ' + currentRoom.roomId + ' is empty, removed');
                }
            }
        });

        ws.on('error', function(error) {
            console.error('WebSocket error:', error);
        });
    }
}

var server = new CollaborationServer();
server.start(PORT);

var heartbeat = setInterval(function() {
    server.wss.clients.forEach(function(ws) {
        if (!ws.isAlive) {
            return ws.terminate();
        }
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);

process.on('SIGINT', function() {
    clearInterval(heartbeat);
    server.wss.clients.forEach(function(ws) {
        ws.close(1000, 'Server shutting down');
    });
    server.server.close();
    process.exit(0);
});
