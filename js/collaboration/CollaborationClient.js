var CollaborationClient = (function() {
    'use strict';

    var CONNECTION_STATES = {
        DISCONNECTED: 'disconnected',
        CONNECTING: 'connecting',
        CONNECTED: 'connected',
        RECONNECTING: 'reconnecting'
    };

    function CollaborationClient(options) {
        this.serverUrl = (options && options.serverUrl) || 'ws://localhost:8080';
        this.roomId = (options && options.roomId) || 'default';
        this.userName = (options && options.userName) || ('用户' + Math.floor(Math.random() * 1000));
        this.userId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);

        this.ws = null;
        this.connectionState = CONNECTION_STATES.DISCONNECTED;
        this.version = 0;
        this.pendingOps = [];
        this.acknowledgedOps = {};

        this.remoteUsers = {};
        this.remoteCursors = {};

        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectBaseDelay = 1000;
        this.heartbeatInterval = null;
        this.heartbeatTimeout = null;

        this.listeners = {
            connected: [],
            disconnected: [],
            connectionError: [],
            stateChanged: [],
            remoteOperation: [],
            userJoined: [],
            userLeft: [],
            remoteCursor: [],
            fullSync: [],
            versionUpdate: []
        };

        this._suppressLocalOps = false;
    }

    CollaborationClient.prototype.on = function(event, callback) {
        if (this.listeners[event]) {
            this.listeners[event].push(callback);
        }
    };

    CollaborationClient.prototype.off = function(event, callback) {
        if (this.listeners[event]) {
            this.listeners[event] = this.listeners[event].filter(function(cb) {
                return cb !== callback;
            });
        }
    };

    CollaborationClient.prototype._emit = function(event, data) {
        if (this.listeners[event]) {
            this.listeners[event].forEach(function(cb) {
                try { cb(data); } catch(e) { console.error('CollaborationClient emit error:', e); }
            });
        }
    };

    CollaborationClient.prototype._setConnectionState = function(state) {
        if (this.connectionState === state) return;
        this.connectionState = state;
        this._emit('stateChanged', state);
    };

    CollaborationClient.prototype.connect = function() {
        if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
            return;
        }

        this._setConnectionState(CONNECTION_STATES.CONNECTING);

        try {
            this.ws = new WebSocket(this.serverUrl);
        } catch(e) {
            this._emit('connectionError', e);
            this._scheduleReconnect();
            return;
        }

        var self = this;

        this.ws.onopen = function() {
            self._setConnectionState(CONNECTION_STATES.CONNECTED);
            self.reconnectAttempts = 0;

            self._sendJoinRoom();

            self._startHeartbeat();

            self._emit('connected', { userId: self.userId, userName: self.userName });
        };

        this.ws.onmessage = function(event) {
            try {
                var message = JSON.parse(event.data);
                self._handleMessage(message);
            } catch(e) {
                console.error('Failed to parse message:', e);
            }
        };

        this.ws.onclose = function(event) {
            self._stopHeartbeat();
            self._setConnectionState(CONNECTION_STATES.DISCONNECTED);
            self._emit('disconnected', { code: event.code, reason: event.reason });

            if (event.code !== 1000) {
                self._scheduleReconnect();
            }
        };

        this.ws.onerror = function(error) {
            self._emit('connectionError', error);
        };
    };

    CollaborationClient.prototype.disconnect = function() {
        this.reconnectAttempts = this.maxReconnectAttempts;
        this._stopHeartbeat();

        if (this.ws) {
            this._sendLeaveRoom();
            try {
                this.ws.close(1000, 'Client disconnect');
            } catch(e) {}
            this.ws = null;
        }

        this._setConnectionState(CONNECTION_STATES.DISCONNECTED);
        this.remoteUsers = {};
        this.remoteCursors = {};
    };

    CollaborationClient.prototype._sendJoinRoom = function() {
        this._send({
            type: 'join',
            roomId: this.roomId,
            userId: this.userId,
            userName: this.userName,
            version: this.version
        });
    };

    CollaborationClient.prototype._sendLeaveRoom = function() {
        this._send({
            type: 'leave',
            roomId: this.roomId,
            userId: this.userId
        });
    };

    CollaborationClient.prototype._send = function(data) {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

        try {
            this.ws.send(JSON.stringify(data));
        } catch(e) {
            console.error('Failed to send message:', e);
        }
    };

    CollaborationClient.prototype._startHeartbeat = function() {
        var self = this;
        this._stopHeartbeat();

        this.heartbeatInterval = setInterval(function() {
            self._send({ type: 'ping', userId: self.userId });
        }, 15000);

        this.heartbeatTimeout = setInterval(function() {
            if (self.ws && self.ws.readyState === WebSocket.OPEN) {
                self.ws.close(4000, 'Heartbeat timeout');
            }
        }, 45000);
    };

    CollaborationClient.prototype._stopHeartbeat = function() {
        if (this.heartbeatInterval) {
            clearInterval(this.heartbeatInterval);
            this.heartbeatInterval = null;
        }
        if (this.heartbeatTimeout) {
            clearInterval(this.heartbeatTimeout);
            this.heartbeatTimeout = null;
        }
    };

    CollaborationClient.prototype._scheduleReconnect = function() {
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            this._setConnectionState(CONNECTION_STATES.DISCONNECTED);
            return;
        }

        this._setConnectionState(CONNECTION_STATES.RECONNECTING);

        var self = this;
        var delay = this.reconnectBaseDelay * Math.pow(2, this.reconnectAttempts);
        delay = Math.min(delay, 30000);
        delay = delay * (0.5 + Math.random() * 0.5);

        this.reconnectAttempts++;

        setTimeout(function() {
            if (self.connectionState === CONNECTION_STATES.RECONNECTING) {
                self.connect();
            }
        }, delay);
    };

    CollaborationClient.prototype._handleMessage = function(message) {
        switch (message.type) {
            case 'welcome':
                this.version = message.version || 0;
                this._emit('fullSync', message);
                break;

            case 'operation':
                this._handleRemoteOperation(message);
                break;

            case 'ack':
                this._handleAck(message);
                break;

            case 'user_joined':
                this.remoteUsers[message.userId] = {
                    userId: message.userId,
                    userName: message.userName,
                    color: message.color
                };
                this._emit('userJoined', this.remoteUsers[message.userId]);
                break;

            case 'user_left':
                var leftUser = this.remoteUsers[message.userId];
                delete this.remoteUsers[message.userId];
                delete this.remoteCursors[message.userId];
                this._emit('userLeft', { userId: message.userId, userName: message.userName });
                break;

            case 'users_list':
                this.remoteUsers = {};
                var self = this;
                (message.users || []).forEach(function(u) {
                    if (u.userId !== self.userId) {
                        self.remoteUsers[u.userId] = u;
                    }
                });
                break;

            case 'cursor':
                if (message.userId !== this.userId) {
                    this.remoteCursors[message.userId] = {
                        noteId: message.noteId,
                        color: message.color,
                        userName: message.userName
                    };
                    this._emit('remoteCursor', {
                        userId: message.userId,
                        noteId: message.noteId,
                        color: message.color,
                        userName: message.userName
                    });
                }
                break;

            case 'sync_response':
                this.version = message.version || 0;
                this._emit('fullSync', message);
                break;

            case 'pong':
                break;

            case 'error':
                console.error('Server error:', message.message);
                this._emit('connectionError', message);
                break;

            case 'conflict':
                this._handleConflict(message);
                break;
        }
    };

    CollaborationClient.prototype._handleRemoteOperation = function(message) {
        var op = message.operation;
        if (!op || !OperationProtocol.validateOperation(op)) return;

        if (op.userId === this.userId) return;

        var transformedPending = [];
        var self = this;
        this.pendingOps.forEach(function(pendingOp) {
            var result = OperationProtocol.resolveConflict(pendingOp, op);
            if (result === op) {
                var transformed = OperationProtocol.transformIndex(pendingOp, op, true);
                if (transformed) {
                    transformedPending.push(transformed);
                }
            } else {
                transformedPending.push(pendingOp);
            }
        });
        this.pendingOps = transformedPending;

        this.version = Math.max(this.version, message.version || 0) + 1;

        this._suppressLocalOps = true;
        this._emit('remoteOperation', op);
        this._suppressLocalOps = false;
    };

    CollaborationClient.prototype._handleAck = function(message) {
        var opId = message.operationId;
        if (opId && this.acknowledgedOps[opId]) {
            var originalOp = this.acknowledgedOps[opId];

            if (message.adjustedVersion) {
                this.version = message.adjustedVersion;
            } else {
                this.version++;
            }

            delete this.acknowledgedOps[opId];

            var idx = this.pendingOps.findIndex(function(op) { return op.id === opId; });
            if (idx >= 0) {
                this.pendingOps.splice(idx, 1);
            }
        }

        this._emit('versionUpdate', this.version);
    };

    CollaborationClient.prototype._handleConflict = function(message) {
        console.warn('Conflict detected:', message);

        if (message.resolution === 'server_wins' && message.serverState) {
            this.version = message.serverState.version || this.version;
            this._suppressLocalOps = true;
            this._emit('fullSync', {
                type: 'sync_response',
                notes: message.serverState.notes,
                barLines: message.serverState.barLines,
                version: message.serverState.version
            });
            this._suppressLocalOps = false;
            this.pendingOps = [];
        }
    };

    CollaborationClient.prototype.sendOperation = function(op) {
        if (this._suppressLocalOps) return false;

        if (!OperationProtocol.validateOperation(op)) {
            console.warn('Invalid operation:', op);
            return false;
        }

        op.version = this.version;
        this.pendingOps.push(op);
        this.acknowledgedOps[op.id] = op;

        this._send({
            type: 'operation',
            roomId: this.roomId,
            userId: this.userId,
            operation: op
        });

        return true;
    };

    CollaborationClient.prototype.sendCursor = function(noteId) {
        this._send({
            type: 'cursor',
            roomId: this.roomId,
            userId: this.userId,
            userName: this.userName,
            noteId: noteId
        });
    };

    CollaborationClient.prototype.requestSync = function() {
        this._send({
            type: 'sync_request',
            roomId: this.roomId,
            userId: this.userId,
            version: this.version
        });
    };

    CollaborationClient.prototype.isConnected = function() {
        return this.connectionState === CONNECTION_STATES.CONNECTED;
    };

    CollaborationClient.prototype.getConnectionState = function() {
        return this.connectionState;
    };

    CollaborationClient.prototype.getRemoteUsers = function() {
        return Object.assign({}, this.remoteUsers);
    };

    CollaborationClient.prototype.getRemoteCursors = function() {
        return Object.assign({}, this.remoteCursors);
    };

    CollaborationClient.prototype.getVersion = function() {
        return this.version;
    };

    CollaborationClient.prototype.setRoomId = function(roomId) {
        if (this.isConnected()) {
            this._sendLeaveRoom();
        }
        this.roomId = roomId;
        if (this.isConnected()) {
            this.version = 0;
            this._sendJoinRoom();
        }
    };

    CollaborationClient.prototype.setUserName = function(name) {
        this.userName = name;
        if (this.isConnected()) {
            this._send({
                type: 'rename',
                roomId: this.roomId,
                userId: this.userId,
                userName: name
            });
        }
    };

    CollaborationClient.CONNECTION_STATES = CONNECTION_STATES;

    return CollaborationClient;
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = CollaborationClient;
}
