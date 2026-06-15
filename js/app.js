(function() {
    'use strict';

    document.addEventListener('DOMContentLoaded', () => {
        const canvas = document.getElementById('scoreCanvas');
        const noteList = document.getElementById('noteList');
        const progressFill = document.getElementById('progressFill');
        const timeDisplay = document.getElementById('timeDisplay');

        const keySelect = document.getElementById('keySelect');
        const timeSignature = document.getElementById('timeSignature');
        const tempoInput = document.getElementById('tempoInput');
        const dottedCheck = document.getElementById('dottedCheck');
        const tieCheck = document.getElementById('tieCheck');

        const playBtn = document.getElementById('playBtn');
        const pauseBtn = document.getElementById('pauseBtn');
        const stopBtn = document.getElementById('stopBtn');

        const addBarLineBtn = document.getElementById('addBarLineBtn');
        const addRestBtn = document.getElementById('addRestBtn');
        const deleteBtn = document.getElementById('deleteBtn');
        const clearBtn = document.getElementById('clearBtn');

        const exportImageBtn = document.getElementById('exportImageBtn');
        const exportMidiBtn = document.getElementById('exportMidiBtn');

        const noteButtons = document.querySelectorAll('.note-btn');
        const octaveButtons = document.querySelectorAll('.octave-btn');
        const durationButtons = document.querySelectorAll('.duration-btn');

        let currentPitch = 1;
        let currentOctave = 0;
        let currentDuration = 1;

        const scoreRenderer = new ScoreRenderer(canvas, {
            key: keySelect.value,
            timeSignature: timeSignature.value,
            tempo: parseInt(tempoInput.value)
        });

        const noteEditor = new NoteEditor(scoreRenderer);

        const synthesizer = new AudioSynthesizer({
            key: keySelect.value,
            tempo: parseInt(tempoInput.value),
            waveType: 'sine'
        });

        const playbackController = new PlaybackController(synthesizer, {
            scoreRenderer: scoreRenderer,
            noteEditor: noteEditor,
            onProgress: (info) => {
                progressFill.style.width = info.progress + '%';
                timeDisplay.textContent = `${info.formattedCurrent} / ${info.formattedTotal}`;
            },
            onStateChange: (state) => {
                playBtn.disabled = state === 'playing';
                pauseBtn.disabled = state !== 'playing';
            },
            onComplete: () => {
                progressFill.style.width = '0%';
            }
        });

        const midiExporter = new MidiExporter({
            key: keySelect.value,
            tempo: parseInt(tempoInput.value),
            timeSignature: timeSignature.value
        });

        const imageExporter = new ImageExporter(scoreRenderer);

        updateNoteList();

        function setActiveButton(buttons, value, attr) {
            buttons.forEach(btn => {
                if (parseFloat(btn.dataset[attr]) === parseFloat(value)) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });
        }

        function updateNoteList() {
            const notes = noteEditor.getNotes();
            noteList.innerHTML = '';

            if (notes.length === 0) {
                noteList.innerHTML = '<div style="color:#999;font-size:12px;text-align:center;padding:20px;">暂无音符</div>';
                return;
            }

            notes.forEach((note, idx) => {
                const item = document.createElement('div');
                item.className = 'note-item';
                if (note.id === noteEditor.selectedNoteId) {
                    item.classList.add('selected');
                }

                const baseDuration = NoteUtils.getBaseDuration(note.duration, note.dotted);
                const durationLabel = NoteUtils.getDurationLabel(note.duration);
                const octaveLabel = NoteUtils.getOctaveLabel(note.octave);

                let pitchText = note.pitch === 0 ? '休止符' :
                    octaveLabel + NoteUtils.getNoteDisplay(note.pitch);
                if (note.pitch > 0 && note.dotted) pitchText += '·';
                if (note.tie) pitchText += ' ⌒';

                const durationText = baseDuration >= 1
                    ? `${baseDuration}拍${note.dotted ? ' (附点)' : ''}`
                    : `${baseDuration === 0.5 ? '1/2' : baseDuration === 0.25 ? '1/4' : baseDuration}拍${note.dotted ? ' (附点)' : ''}`;

                const actualDurationText = `实际: ${note.duration.toFixed(2)}拍`;

                item.innerHTML = `
                    <span class="note-info">${idx + 1}. ${pitchText} ${durationLabel ? '<small>(' + durationLabel + ')</small>' : ''}</span>
                    <span class="note-duration" title="${actualDurationText}">${durationText}</span>
                `;

                item.addEventListener('click', () => {
                    noteEditor.setSelectedNote(note.id);
                    if (synthesizer.isInitialized && note.pitch > 0) {
                        synthesizer.playNotePreview(note);
                    }
                    updateNoteList();
                });

                noteList.appendChild(item);
            });
        }

        noteButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                currentPitch = parseInt(btn.dataset.pitch);
                setActiveButton(noteButtons, currentPitch, 'pitch');
                noteEditor.setTool('pitch', currentPitch);
            });
        });

        octaveButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                octaveButtons.forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                currentOctave = parseInt(btn.dataset.octave);
                noteEditor.setTool('octave', currentOctave);
            });
        });

        durationButtons.forEach(btn => {
            btn.addEventListener('click', () => {
                currentDuration = parseFloat(btn.dataset.duration);
                setActiveButton(durationButtons, currentDuration, 'duration');
                noteEditor.setTool('duration', currentDuration);
            });
        });

        dottedCheck.addEventListener('change', () => {
            noteEditor.setTool('dotted', dottedCheck.checked);
        });

        tieCheck.addEventListener('change', () => {
            noteEditor.setTool('tie', tieCheck.checked);
        });

        keySelect.addEventListener('change', () => {
            scoreRenderer.setKey(keySelect.value);
            synthesizer.setKey(keySelect.value);
            midiExporter.setKey(keySelect.value);
        });

        timeSignature.addEventListener('change', () => {
            scoreRenderer.setTimeSignature(timeSignature.value);
            midiExporter.setTimeSignature(timeSignature.value);
        });

        tempoInput.addEventListener('change', () => {
            const tempo = Math.max(40, Math.min(240, parseInt(tempoInput.value) || 120));
            tempoInput.value = tempo;
            scoreRenderer.setTempo(tempo);
            synthesizer.setTempo(tempo);
            midiExporter.setTempo(tempo);
        });

        playBtn.addEventListener('click', async () => {
            if (!synthesizer.isInitialized) {
                try {
                    await synthesizer.init();
                } catch (e) {
                    alert('音频系统初始化失败: ' + e.message);
                    return;
                }
            }
            playbackController.play();
        });

        pauseBtn.addEventListener('click', () => {
            playbackController.pause();
        });

        stopBtn.addEventListener('click', () => {
            playbackController.stop();
        });

        addBarLineBtn.addEventListener('click', () => {
            noteEditor.addBarLine();
        });

        addRestBtn.addEventListener('click', () => {
            noteEditor.addRest();
            updateNoteList();
        });

        deleteBtn.addEventListener('click', () => {
            if (noteEditor.selectedNoteId) {
                noteEditor.deleteSelectedNote();
            } else if (noteEditor.selectedBarLineId) {
                noteEditor.deleteSelectedBarLine();
            }
            updateNoteList();
        });

        clearBtn.addEventListener('click', () => {
            if (confirm('确定要清空所有音符吗？')) {
                noteEditor.clearAll();
                updateNoteList();
            }
        });

        exportImageBtn.addEventListener('click', () => {
            imageExporter.download('简谱导出_' + new Date().toLocaleDateString() + '.png', {
                format: 'image/png',
                scale: 2,
                quality: 0.95
            })
            .then(() => {
                alert('图片已下载！');
            })
            .catch(err => {
                console.error('导出图片失败:', err);
                alert('导出图片失败: ' + err.message);
            });
        });

        exportMidiBtn.addEventListener('click', () => {
            const notes = noteEditor.getNotes();
            if (notes.length === 0) {
                alert('没有可导出的音符！');
                return;
            }
            midiExporter.download(notes, '简谱导出_' + new Date().toLocaleDateString() + '.mid');
            alert('MIDI文件已下载！');
        });

        noteEditor.on('notesChanged', () => {
            updateNoteList();
        });

        noteEditor.on('noteAdded', (note) => {
            updateNoteList();
            if (synthesizer.isInitialized && note.pitch > 0) {
                synthesizer.playNotePreview(note);
            }
        });

        noteEditor.on('noteDeleted', () => {
            updateNoteList();
        });

        noteEditor.on('selectionChanged', () => {
            updateNoteList();

            if (collabClient && collabClient.isConnected()) {
                var selId = noteEditor.selectedNoteId || noteEditor.selectedBarLineId;
                if (selId) {
                    collabClient.sendCursor(selId);
                }
            }
        });

        setActiveButton(noteButtons, currentPitch, 'pitch');
        setActiveButton(durationButtons, currentDuration, 'duration');

        noteEditor.setTool('pitch', currentPitch);
        noteEditor.setTool('octave', currentOctave);
        noteEditor.setTool('duration', currentDuration);

        setTimeout(() => {
            scoreRenderer.render();
        }, 100);

        var collabClient = null;
        var myUserColor = '#667eea';

        var collabServerInput = document.getElementById('collabServer');
        var collabRoomInput = document.getElementById('collabRoom');
        var collabUserNameInput = document.getElementById('collabUserName');
        var collabConnectBtn = document.getElementById('collabConnectBtn');
        var collabDisconnectBtn = document.getElementById('collabDisconnectBtn');
        var collabStatusDot = document.getElementById('collabStatusDot');
        var collabStatusText = document.getElementById('collabStatusText');
        var collabVersionEl = document.getElementById('collabVersion');
        var collabUsersList = document.getElementById('collabUsersList');

        var storedName = localStorage.getItem('jianpu_collab_username') || '';
        if (storedName) {
            collabUserNameInput.value = storedName;
        }

        function updateCollabStatus(state) {
            collabStatusDot.className = 'status-dot ' + state;
            var labels = {
                'disconnected': '未连接',
                'connecting': '连接中...',
                'connected': '已连接',
                'reconnecting': '重连中...'
            };
            collabStatusText.textContent = labels[state] || state;
        }

        function updateVersionBadge(version) {
            collabVersionEl.textContent = 'v' + version;
        }

        function updateUsersList() {
            if (!collabClient) return;

            var users = collabClient.getRemoteUsers();
            var userKeys = Object.keys(users);

            if (userKeys.length === 0) {
                collabUsersList.innerHTML = '<div class="users-empty">暂无其他用户</div>';
                return;
            }

            collabUsersList.innerHTML = '';
            userKeys.forEach(function(userId) {
                var user = users[userId];
                var item = document.createElement('div');
                item.className = 'user-item';
                item.innerHTML = '<span class="user-color-dot" style="background:' + user.color + '"></span>' +
                    '<span class="user-name">' + user.userName + '</span>';
                collabUsersList.appendChild(item);
            });

            addSelfToUsersList();
        }

        function addSelfToUsersList() {
            var selfItem = document.createElement('div');
            selfItem.className = 'user-item';
            selfItem.innerHTML = '<span class="user-color-dot" style="background:' + myUserColor + '"></span>' +
                '<span class="user-name">' + (collabClient ? collabClient.userName : '我') + '</span>' +
                '<span class="user-you">我</span>';
            collabUsersList.insertBefore(selfItem, collabUsersList.firstChild);
        }

        collabConnectBtn.addEventListener('click', function() {
            var serverUrl = collabServerInput.value.trim();
            var roomId = collabRoomInput.value.trim() || 'room1';
            var userName = collabUserNameInput.value.trim() || ('用户' + Math.floor(Math.random() * 1000));

            if (!serverUrl) {
                alert('请输入服务器地址');
                return;
            }

            localStorage.setItem('jianpu_collab_username', userName);

            collabClient = new CollaborationClient({
                serverUrl: serverUrl,
                roomId: roomId,
                userName: userName
            });

            noteEditor.setCollaborationClient(collabClient);

            collabClient.on('stateChanged', function(state) {
                updateCollabStatus(state);
                var isConnected = state === 'connected';
                collabConnectBtn.disabled = isConnected;
                collabDisconnectBtn.disabled = !isConnected;
                collabServerInput.disabled = isConnected;
                collabRoomInput.disabled = isConnected;

                if (state === 'disconnected' || state === 'reconnecting') {
                    collabConnectBtn.disabled = false;
                }
            });

            collabClient.on('connected', function(info) {
                console.log('已连接到协作服务器，用户:', info.userName);
            });

            collabClient.on('disconnected', function() {
                updateUsersList();
                clearRemoteCursors();
            });

            collabClient.on('fullSync', function(message) {
                if (message.notes && message.barLines) {
                    noteEditor.loadFullState(message.notes, message.barLines);
                    updateNoteList();
                }
                if (message.version !== undefined) {
                    updateVersionBadge(message.version);
                }
                if (message.users) {
                    updateUsersList();
                }
                if (message.color) {
                    myUserColor = message.color;
                    updateUsersList();
                }
            });

            collabClient.on('remoteOperation', function(op) {
                noteEditor.applyRemoteOperation(op);
                updateNoteList();
            });

            collabClient.on('versionUpdate', function(version) {
                updateVersionBadge(version);
            });

            collabClient.on('userJoined', function(user) {
                updateUsersList();
            });

            collabClient.on('userLeft', function() {
                updateUsersList();
                clearRemoteCursors();
            });

            collabClient.on('remoteCursor', function(cursor) {
                showRemoteCursor(cursor);
            });

            collabClient.on('connectionError', function(err) {
                console.error('协作连接错误:', err);
            });

            noteEditor.on('localOperation', function(operation) {
                if (collabClient && collabClient.isConnected()) {
                    collabClient.sendOperation(operation);
                }
            });

            collabClient.connect();
        });

        collabDisconnectBtn.addEventListener('click', function() {
            if (collabClient) {
                collabClient.disconnect();
                noteEditor.setCollaborationClient(null);
                collabClient = null;
                clearRemoteCursors();
                updateUsersList();
            }
        });

        var remoteCursorElements = {};

        function showRemoteCursor(cursor) {
            if (!cursor || !cursor.noteId) return;

            var userId = cursor.userId;
            if (!remoteCursorElements[userId]) {
                var container = document.createElement('div');
                container.className = 'remote-cursor-indicator';

                var dot = document.createElement('div');
                dot.className = 'remote-cursor-dot';
                dot.style.background = cursor.color;

                var label = document.createElement('div');
                label.className = 'remote-cursor-label';
                label.style.background = cursor.color;
                label.textContent = cursor.userName || '';

                container.appendChild(dot);
                container.appendChild(label);

                document.getElementById('scoreContainer').style.position = 'relative';
                document.getElementById('scoreContainer').appendChild(container);

                remoteCursorElements[userId] = { element: container, noteId: null };
            }

            var entry = remoteCursorElements[userId];
            entry.noteId = cursor.noteId;

            var notePositions = scoreRenderer._calculateNotePositions();
            var noteIndex = noteEditor.notes.findIndex(function(n) { return n.id === cursor.noteId; });

            if (noteIndex >= 0 && notePositions[noteIndex]) {
                var pos = notePositions[noteIndex];
                var canvasRect = canvas.getBoundingClientRect();
                var containerRect = document.getElementById('scoreContainer').getBoundingClientRect();
                var scaleX = canvasRect.width / canvas.offsetWidth;
                var scaleY = canvasRect.height / canvas.offsetHeight;

                var x = pos.x * scaleX + (canvasRect.left - containerRect.left);
                var y = pos.y * scaleY + (canvasRect.top - containerRect.top) - 30;

                entry.element.style.left = x + 'px';
                entry.element.style.top = y + 'px';
                entry.element.style.display = 'flex';
            } else {
                entry.element.style.display = 'none';
            }
        }

        function clearRemoteCursors() {
            Object.keys(remoteCursorElements).forEach(function(userId) {
                if (remoteCursorElements[userId].element && remoteCursorElements[userId].element.parentNode) {
                    remoteCursorElements[userId].element.parentNode.removeChild(remoteCursorElements[userId].element);
                }
            });
            remoteCursorElements = {};
        }
    });
})();
