const TemporaryRoom = require('../models/TemporaryRoom');
const TemporaryMessage = require('../models/TemporaryMessage');
const {
    sanitizeMessageContent,
    verifyActiveRoomSession,
    sanitizeRoomPublic,
    sanitizeTempMessage,
    markSocketJoined,
    markSocketLeft,
    destroyTemporaryRoom
} = require('./temporaryRoom.service');

function emitCreatorDashboardUpdate(io, creatorId, roomDoc) {
    if (!io || !creatorId || !roomDoc) return;
    io.to(`user:${creatorId}`).emit('temporary_room_status_updated', {
        room: sanitizeRoomPublic(roomDoc)
    });
}

async function leaveCurrentTempRoom(io, socket, explicitLeave = false) {
    const roomId = socket.activeTempRoomId;
    const participantId = socket.activeTempParticipantId;
    const displayName = socket.activeTempDisplayName;
    if (!roomId || !participantId) return;

    socket.leave(`temp:${roomId}`);
    socket.activeTempRoomId = null;
    socket.activeTempParticipantId = null;
    socket.activeTempDisplayName = null;
    socket.activeTempAvatar = null;
    socket.activeTempRole = null;

    const updatedRoom = await markSocketLeft(roomId, participantId, socket.id, io);
    if (updatedRoom) {
        const publicRoom = sanitizeRoomPublic(updatedRoom);
        io.to(`temp:${roomId}`).emit('temporary_room_user_left', {
            roomId,
            participantId,
            displayName: displayName || 'Participant',
            participants: publicRoom.participants,
            onlineCount: publicRoom.onlineCount,
            room: publicRoom,
            explicitLeave: Boolean(explicitLeave)
        });
        emitCreatorDashboardUpdate(io, updatedRoom.creatorId, updatedRoom);
    }
}

function registerTemporaryRoomHandlers(io, socket) {
    socket.on('temporary_room_join', async (payload = {}, ack) => {
        try {
            const rawSession =
                (typeof payload?.sessionToken === 'string' && payload.sessionToken.trim()) ||
                (typeof socket.handshake.auth?.tempToken === 'string' && socket.handshake.auth.tempToken.trim()) ||
                '';

            const verified = await verifyActiveRoomSession(rawSession, null, io);
            if (!verified) {
                if (typeof ack === 'function') {
                    ack({
                        ok: false,
                        code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND',
                        message: 'This temporary chat has ended or your session is invalid.'
                    });
                }
                return;
            }

            const { room, participant } = verified;

            // Enforce strict identity scoping for both guest sockets and authenticated Candy Chat users
            if (!socket.user) {
                if (
                    !socket.tempSession ||
                    socket.tempSession.room.roomId !== room.roomId ||
                    socket.tempSession.participant.participantId !== participant.participantId
                ) {
                    if (typeof ack === 'function') ack({ ok: false, message: 'Unauthorized temporary session.' });
                    return;
                }
            } else if (participant.userId && participant.userId !== socket.user.id) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Session does not match signed-in account.' });
                return;
            }

            if (socket.activeTempRoomId && socket.activeTempRoomId !== room.roomId) {
                await leaveCurrentTempRoom(io, socket, false);
            }

            const socketRoom = `temp:${room.roomId}`;
            socket.join(socketRoom);
            socket.activeTempRoomId = room.roomId;
            socket.activeTempParticipantId = participant.participantId;
            socket.activeTempDisplayName = participant.displayName;
            socket.activeTempAvatar = participant.avatar || '';
            socket.activeTempRole = participant.role;

            const updatedRoom = await markSocketJoined(room.roomId, participant.participantId, socket.id, io);
            const activeDoc = updatedRoom || room;
            const publicRoom = sanitizeRoomPublic(activeDoc);

            const messages = await TemporaryMessage.find({ roomId: room.roomId })
                .sort({ timestamp: 1, _id: 1 })
                .lean();
            const sanitizedMessages = messages.map(sanitizeTempMessage);

            const selfParticipant = {
                participantId: participant.participantId,
                displayName: participant.displayName,
                avatar: participant.avatar || '',
                role: participant.role,
                isGuest: Boolean(participant.isGuest)
            };

            socket.emit('temporary_room_joined', {
                room: publicRoom,
                participant: selfParticipant,
                messages: sanitizedMessages
            });

            socket.to(socketRoom).emit('temporary_room_user_joined', {
                roomId: room.roomId,
                participant: { ...selfParticipant, online: true },
                participants: publicRoom.participants,
                onlineCount: publicRoom.onlineCount,
                room: publicRoom
            });

            emitCreatorDashboardUpdate(io, activeDoc.creatorId, activeDoc);

            if (typeof ack === 'function') {
                ack({
                    ok: true,
                    room: publicRoom,
                    participant: selfParticipant,
                    messages: sanitizedMessages
                });
            }
        } catch (error) {
            console.error('Temporary room join socket error:', error?.message || error);
            if (typeof ack === 'function') {
                ack({ ok: false, message: 'Unable to join temporary chatroom.' });
            }
        }
    });

    socket.on('temporary_room_leave', async (payload = {}, ack) => {
        try {
            const requestedRoomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
            if (requestedRoomId && socket.activeTempRoomId && requestedRoomId !== socket.activeTempRoomId) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Room mismatch.' });
                return;
            }
            await leaveCurrentTempRoom(io, socket, true);
            if (typeof ack === 'function') ack({ ok: true });
        } catch {
            if (typeof ack === 'function') ack({ ok: false });
        }
    });

    socket.on('temporary_send_message', async (data = {}, ack) => {
        try {
            const activeRoomId = socket.activeTempRoomId;
            const activeParticipantId = socket.activeTempParticipantId;
            if (!activeRoomId || !activeParticipantId) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Not connected to an active temporary room.' });
                return;
            }

            if (typeof data?.roomId === 'string' && data.roomId.trim() && data.roomId.trim() !== activeRoomId) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Unauthorized temporary room target.' });
                return;
            }

            const room = await TemporaryRoom.findOne({ roomId: activeRoomId }).lean();
            if (!room || room.status !== 'active') {
                socket.emit('temporary_room_ended', {
                    roomId: activeRoomId,
                    message: 'This temporary chat has ended.'
                });
                if (typeof ack === 'function') {
                    ack({ ok: false, code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'This temporary chat has ended.' });
                }
                return;
            }

            if (new Date(room.expiresAt).getTime() <= Date.now()) {
                await destroyTemporaryRoom({ roomId: activeRoomId, reason: 'expired', io });
                if (typeof ack === 'function') {
                    ack({ ok: false, code: 'TEMP_ROOM_EXPIRED', message: 'This temporary chat has expired.' });
                }
                return;
            }

            const participant = (room.participants || []).find((p) => p.participantId === activeParticipantId);
            if (!participant) {
                if (typeof ack === 'function') ack({ ok: false, message: 'You are no longer a participant in this room.' });
                return;
            }

            const content = sanitizeMessageContent(data?.content, 5000);
            if (!content) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Message cannot be empty.' });
                return;
            }

            const now = new Date();
            const messageDoc = {
                id: typeof data?.id === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(data.id.trim())
                    ? data.id.trim()
                    : `tmsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                roomId: activeRoomId,
                senderId: participant.participantId,
                senderName: participant.displayName,
                avatar: participant.avatar || '',
                content,
                timestamp: now,
                time: typeof data?.time === 'string' && data.time.trim()
                    ? data.time.trim().slice(0, 24)
                    : now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                expireAt: room.expiresAt
            };

            await Promise.all([
                TemporaryMessage.create(messageDoc),
                TemporaryRoom.updateOne({ roomId: activeRoomId }, { $set: { lastActivityAt: now } })
            ]);

            const payload = sanitizeTempMessage(messageDoc);
            socket.to(`temp:${activeRoomId}`).emit('temporary_receive_message', {
                roomId: activeRoomId,
                message: payload
            });

            if (typeof ack === 'function') {
                ack({ ok: true, message: payload });
            }
        } catch (error) {
            console.error('Temporary send message error:', error?.message || error);
            if (typeof ack === 'function') {
                ack({ ok: false, message: 'Failed to send message.' });
            }
        }
    });

    socket.on('temporary_typing', (payload = {}) => {
        const activeRoomId = socket.activeTempRoomId;
        if (!activeRoomId) return;
        const reqRoomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
        if (reqRoomId && reqRoomId !== activeRoomId) return;

        socket.to(`temp:${activeRoomId}`).emit('temporary_user_typing', {
            roomId: activeRoomId,
            participantId: socket.activeTempParticipantId,
            displayName: socket.activeTempDisplayName || 'Participant'
        });
    });

    socket.on('temporary_stop_typing', (payload = {}) => {
        const activeRoomId = socket.activeTempRoomId;
        if (!activeRoomId) return;
        const reqRoomId = typeof payload?.roomId === 'string' ? payload.roomId.trim() : '';
        if (reqRoomId && reqRoomId !== activeRoomId) return;

        socket.to(`temp:${activeRoomId}`).emit('temporary_user_stopped_typing', {
            roomId: activeRoomId,
            participantId: socket.activeTempParticipantId
        });
    });

    socket.on('disconnect', async () => {
        if (socket.activeTempRoomId) {
            await leaveCurrentTempRoom(io, socket, false);
        }
    });
}

module.exports = { registerTemporaryRoomHandlers };
