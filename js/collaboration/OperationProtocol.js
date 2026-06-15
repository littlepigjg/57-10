var OperationProtocol = (function() {
    'use strict';

    var OP_TYPES = {
        ADD_NOTE: 'ADD_NOTE',
        DELETE_NOTE: 'DELETE_NOTE',
        UPDATE_NOTE: 'UPDATE_NOTE',
        MOVE_NOTE: 'MOVE_NOTE',
        ADD_BARLINE: 'ADD_BARLINE',
        DELETE_BARLINE: 'DELETE_BARLINE',
        UPDATE_BARLINE: 'UPDATE_BARLINE',
        FULL_SYNC: 'FULL_SYNC',
        CURSOR_MOVE: 'CURSOR_MOVE',
        SELECTION_CHANGE: 'SELECTION_CHANGE'
    };

    function createOperation(type, data, userId, version) {
        return {
            id: 'op_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            type: type,
            data: data,
            userId: userId,
            version: version || 0,
            timestamp: Date.now()
        };
    }

    function transformIndex(localOp, remoteOp, isLocal) {
        if (!localOp || !remoteOp) return localOp;

        var localType = localOp.type;
        var remoteType = remoteOp.type;

        if (remoteType === OP_TYPES.ADD_NOTE) {
            if (localType === OP_TYPES.ADD_NOTE || localType === OP_TYPES.DELETE_NOTE || localType === OP_TYPES.MOVE_NOTE) {
                var remoteIdx = remoteOp.data.index;
                var localIdx = localOp.data.index;

                if (isLocal) {
                    if (remoteIdx <= localIdx) {
                        localOp.data.index = localIdx + 1;
                    }
                } else {
                    if (localIdx <= remoteIdx) {
                        remoteOp.data.index = remoteIdx + 1;
                    }
                }
            }
        } else if (remoteType === OP_TYPES.DELETE_NOTE) {
            if (localType === OP_TYPES.ADD_NOTE || localType === OP_TYPES.DELETE_NOTE || localType === OP_TYPES.MOVE_NOTE) {
                var remoteIdx2 = remoteOp.data.index;
                var localIdx2 = localOp.data.index;

                if (isLocal) {
                    if (remoteIdx2 < localIdx2) {
                        localOp.data.index = localIdx2 - 1;
                    } else if (remoteIdx2 === localIdx2) {
                        return null;
                    }
                } else {
                    if (localIdx2 < remoteIdx2) {
                        remoteOp.data.index = remoteIdx2 - 1;
                    } else if (localIdx2 === remoteIdx2) {
                        return null;
                    }
                }
            }
        }

        return isLocal ? localOp : remoteOp;
    }

    function resolveConflict(localOp, remoteOp) {
        if (!localOp || !remoteOp) return remoteOp;

        if (localOp.type === OP_TYPES.UPDATE_NOTE && remoteOp.type === OP_TYPES.UPDATE_NOTE) {
            if (localOp.data.id === remoteOp.data.id) {
                if (remoteOp.timestamp >= localOp.timestamp) {
                    return remoteOp;
                }
                return localOp;
            }
        }

        if (localOp.type === OP_TYPES.UPDATE_NOTE && remoteOp.type === OP_TYPES.DELETE_NOTE) {
            if (localOp.data.id === remoteOp.data.id) {
                return remoteOp;
            }
        }

        if (localOp.type === OP_TYPES.DELETE_NOTE && remoteOp.type === OP_TYPES.UPDATE_NOTE) {
            if (localOp.data.id === remoteOp.data.id) {
                return localOp;
            }
        }

        return remoteOp;
    }

    function createFullSyncOperation(notes, barLines, userId, version) {
        return createOperation(OP_TYPES.FULL_SYNC, {
            notes: notes.map(function(n) { return NoteUtils.cloneNote(n); }),
            barLines: barLines.map(function(b) { return Object.assign({}, b); })
        }, userId, version);
    }

    function createAddNoteOp(note, index, userId, version) {
        return createOperation(OP_TYPES.ADD_NOTE, {
            note: NoteUtils.cloneNote(note),
            index: index
        }, userId, version);
    }

    function createDeleteNoteOp(noteId, index, userId, version) {
        return createOperation(OP_TYPES.DELETE_NOTE, {
            id: noteId,
            index: index
        }, userId, version);
    }

    function createUpdateNoteOp(noteId, updates, userId, version) {
        return createOperation(OP_TYPES.UPDATE_NOTE, {
            id: noteId,
            updates: Object.assign({}, updates)
        }, userId, version);
    }

    function createMoveNoteOp(noteId, fromIndex, toIndex, userId, version) {
        return createOperation(OP_TYPES.MOVE_NOTE, {
            id: noteId,
            fromIndex: fromIndex,
            toIndex: toIndex
        }, userId, version);
    }

    function createAddBarLineOp(barLine, userId, version) {
        return createOperation(OP_TYPES.ADD_BARLINE, {
            barLine: Object.assign({}, barLine)
        }, userId, version);
    }

    function createDeleteBarLineOp(barLineId, userId, version) {
        return createOperation(OP_TYPES.DELETE_BARLINE, {
            id: barLineId
        }, userId, version);
    }

    function createCursorMoveOp(noteId, userId, version) {
        return createOperation(OP_TYPES.CURSOR_MOVE, {
            noteId: noteId
        }, userId, version);
    }

    function validateOperation(op) {
        if (!op || !op.type || !op.data || !op.userId) return false;
        if (!OP_TYPES[op.type]) return false;

        switch (op.type) {
            case OP_TYPES.ADD_NOTE:
                return op.data.note && typeof op.data.index === 'number';
            case OP_TYPES.DELETE_NOTE:
                return op.data.id && typeof op.data.index === 'number';
            case OP_TYPES.UPDATE_NOTE:
                return op.data.id && op.data.updates;
            case OP_TYPES.MOVE_NOTE:
                return op.data.id && typeof op.data.fromIndex === 'number' && typeof op.data.toIndex === 'number';
            case OP_TYPES.ADD_BARLINE:
                return op.data.barLine && op.data.barLine.id;
            case OP_TYPES.DELETE_BARLINE:
                return op.data.id;
            case OP_TYPES.FULL_SYNC:
                return Array.isArray(op.data.notes) && Array.isArray(op.data.barLines);
            case OP_TYPES.CURSOR_MOVE:
                return true;
            default:
                return false;
        }
    }

    return {
        OP_TYPES: OP_TYPES,
        createOperation: createOperation,
        transformIndex: transformIndex,
        resolveConflict: resolveConflict,
        createFullSyncOperation: createFullSyncOperation,
        createAddNoteOp: createAddNoteOp,
        createDeleteNoteOp: createDeleteNoteOp,
        createUpdateNoteOp: createUpdateNoteOp,
        createMoveNoteOp: createMoveNoteOp,
        createAddBarLineOp: createAddBarLineOp,
        createDeleteBarLineOp: createDeleteBarLineOp,
        createCursorMoveOp: createCursorMoveOp,
        validateOperation: validateOperation
    };
})();

if (typeof module !== 'undefined' && module.exports) {
    module.exports = OperationProtocol;
}
