const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const TemporaryRoom = require('../models/TemporaryRoom');
const TemporaryMessage = require('../models/TemporaryMessage');

const DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_GRACE_MS = 60 * 1000; // 60 seconds reconnect window when all disconnect
const DEFAULT_SWEEP_MS = 15 * 1000;

const expiryTimers = new Map(); // roomId -> Timeout
const graceTimers = new Map(); // roomId -> Timeout
const activeRoomSockets = new Map(); // roomId -> Map<participantId, Set<socketId>>
const destroyingRooms = new Set();

let sweepInterval = null;

function getDefaultTtlMs() {
    const raw = Number(process.env.TEMP_ROOM_TTL_MS);
    return Number.isFinite(raw) && raw >= 5000 ? raw : DEFAULT_TTL_MS;
}

function getGracePeriodMs() {
    const raw = Number(process.env.TEMP_ROOM_DISCONNECT_GRACE_MS);
    return Number.isFinite(raw) && raw >= 1000 ? raw : DEFAULT_GRACE_MS;
}

function getSweepIntervalMs() {
    const raw = Number(process.env.TEMP_ROOM_SWEEP_INTERVAL_MS);
    return Number.isFinite(raw) && raw >= 1000 ? raw : DEFAULT_SWEEP_MS;
}

function getJwtSecretOrThrow() {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('JWT_SECRET is not configured on the server.');
    }
    return secret;
}

function generateRoomId() {
    return `temp_${crypto.randomBytes(12).toString('hex')}`;
}

function generateShortCode() {
    return `TC-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function generateInviteToken() {
    return crypto.randomBytes(32).toString('base64url');
}

function generateParticipantId(prefix = 'guest') {
    return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function hashesEqual(hexA, hexB) {
    if (!hexA || !hexB || typeof hexA !== 'string' || typeof hexB !== 'string') {
        return false;
    }
    const bufA = Buffer.from(hexA, 'utf8');
    const bufB = Buffer.from(hexB, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeDisplayName(name, maxLen = 40) {
    const cleaned = String(name || '')
        .replace(/[\x00-\x1F\x7F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return cleaned.slice(0, maxLen);
}

function sanitizeMessageContent(text, maxLen = 5000) {
    const cleaned = String(text || '')
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
        .slice(0, maxLen);
    return cleaned.trim() ? cleaned : '';
}

function issueTempSessionToken({ roomId, participantId, role, isGuest, expiresAt }) {
    const secret = getJwtSecretOrThrow();
    const jti = crypto.randomBytes(16).toString('hex');
    const ttlSeconds = Math.max(30, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000) + 60);
    const token = jwt.sign(
        {
            kind: 'temporary_room_session',
            roomId,
            participantId,
            role,
            isGuest: Boolean(isGuest),
            jti
        },
        secret,
        { expiresIn: ttlSeconds }
    );
    return {
        token,
        sessionTokenHash: hashToken(jti)
    };
}

function verifyTempSessionToken(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    try {
        const decoded = jwt.verify(rawToken.trim(), getJwtSecretOrThrow());
        if (
            !decoded ||
            decoded.kind !== 'temporary_room_session' ||
            !decoded.roomId ||
            !decoded.participantId ||
            !decoded.jti
        ) {
            return null;
        }
        return decoded;
    } catch {
        return null;
    }
}

function getOnlineCount(roomId) {
    const pMap = activeRoomSockets.get(roomId);
    if (!pMap) return 0;
    let count = 0;
    for (const sockSet of pMap.values()) {
        if (sockSet.size > 0) count += 1;
    }
    return count;
}

function isParticipantOnline(roomId, participantId) {
    const pMap = activeRoomSockets.get(roomId);
    if (!pMap) return false;
    const sockSet = pMap.get(participantId);
    return Boolean(sockSet && sockSet.size > 0);
}

function sanitizeParticipants(room) {
    const participants = Array.isArray(room?.participants) ? room.participants : [];
    return participants.map((p) => ({
        participantId: p.participantId,
        displayName: p.displayName,
        avatar: p.avatar || '',
        role: p.role,
        isGuest: Boolean(p.isGuest),
        online: activeRoomSockets.has(room.roomId) ? isParticipantOnline(room.roomId, p.participantId) : Boolean(p.online),
        joinedAt: p.joinedAt
    }));
}

function sanitizeRoomPublic(room, includeParticipants = true) {
    if (!room) return null;
    const participants = sanitizeParticipants(room);
    return {
        roomId: room.roomId,
        shortCode: room.shortCode,
        creatorName: room.creatorName,
        maxParticipants: room.maxParticipants || 2,
        participantCount: participants.length,
        onlineCount: participants.filter((p) => p.online).length,
        isFull: participants.length >= (room.maxParticipants || 2),
        status: room.status,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
        lastActivityAt: room.lastActivityAt,
        ...(includeParticipants ? { participants } : {})
    };
}

function sanitizeTempMessage(msg) {
    return {
        id: msg.id,
        roomId: msg.roomId,
        senderId: msg.senderId,
        senderName: msg.senderName,
        avatar: msg.avatar || '',
        content: msg.content,
        timestamp: msg.timestamp,
        time: msg.time || ''
    };
}

function clearRoomTimers(roomId) {
    const expTimer = expiryTimers.get(roomId);
    if (expTimer) {
        clearTimeout(expTimer);
        expiryTimers.delete(roomId);
    }
    const graceTimer = graceTimers.get(roomId);
    if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimers.delete(roomId);
    }
}

async function destroyTemporaryRoom({ roomId, reason = 'ended', io = null, actorName = '', creatorId = '' } = {}) {
    if (!roomId || destroyingRooms.has(roomId)) return;
    destroyingRooms.add(roomId);

    try {
        clearRoomTimers(roomId);

        let targetCreatorId = creatorId;
        if (io) {
            if (!targetCreatorId) {
                const roomMeta = await TemporaryRoom.findOne({ roomId }).select('creatorId').lean().catch(() => null);
                targetCreatorId = roomMeta?.creatorId || '';
            }

            const socketRoom = `temp:${roomId}`;
            const eventName = reason === 'expired' ? 'temporary_room_expired' : 'temporary_room_ended';
            const payload = reason === 'expired'
                ? {
                    roomId,
                    reason: 'expired',
                    message: 'This temporary chat has expired and was permanently deleted.'
                }
                : {
                    roomId,
                    reason,
                    message: 'This temporary chat has ended.',
                    endedBy: actorName || 'Creator'
                };

            const targetRooms = targetCreatorId ? [socketRoom, `user:${targetCreatorId}`] : [socketRoom];
            io.to(targetRooms).emit(eventName, payload);

            // Disconnect or remove sockets from temporary room immediately
            const connected = await io.in(socketRoom).fetchSockets().catch(() => []);
            for (const s of connected) {
                s.leave(socketRoom);
                if (s.activeTempRoomId === roomId) {
                    s.activeTempRoomId = null;
                }
                if (s.isTempGuest) {
                    setTimeout(() => {
                        try {
                            s.disconnect(true);
                        } catch {
                            // Ignore already disconnected sockets
                        }
                    }, 120);
                }
            }
        }

        activeRoomSockets.delete(roomId);

        await Promise.all([
            TemporaryMessage.deleteMany({ roomId }),
            TemporaryRoom.deleteOne({ roomId })
        ]);
    } catch (err) {
        console.error('Temporary room cleanup error:', err?.message || err);
    } finally {
        destroyingRooms.delete(roomId);
    }
}

function scheduleRoomExpiry(room, io = null) {
    if (!room?.roomId || !room?.expiresAt) return;
    const existing = expiryTimers.get(room.roomId);
    if (existing) clearTimeout(existing);

    const remainingMs = new Date(room.expiresAt).getTime() - Date.now();
    if (remainingMs <= 0) {
        void destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
        return;
    }

    const delay = Math.min(remainingMs, 2147483647);
    const timer = setTimeout(() => {
        expiryTimers.delete(room.roomId);
        void destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
    }, delay);
    if (typeof timer.unref === 'function') timer.unref();
    expiryTimers.set(room.roomId, timer);
}

function cancelGraceCleanup(roomId) {
    const existing = graceTimers.get(roomId);
    if (existing) {
        clearTimeout(existing);
        graceTimers.delete(roomId);
    }
}

async function scheduleGraceCleanup(roomId, io = null) {
    if (!roomId || destroyingRooms.has(roomId)) return;
    const graceMs = getGracePeriodMs();
    const now = new Date();

    await TemporaryRoom.updateOne(
        { roomId, status: 'active' },
        { $set: { allDisconnectedAt: now } }
    ).catch(() => {});

    cancelGraceCleanup(roomId);
    const timer = setTimeout(async () => {
        graceTimers.delete(roomId);
        if (getOnlineCount(roomId) > 0) return;
        const room = await TemporaryRoom.findOne({ roomId }).lean().catch(() => null);
        if (!room || !room.allDisconnectedAt) return;
        await destroyTemporaryRoom({ roomId, reason: 'expired', io });
    }, graceMs);
    if (typeof timer.unref === 'function') timer.unref();
    graceTimers.set(roomId, timer);
}

async function markSocketJoined(roomId, participantId, socketId, io = null) {
    cancelGraceCleanup(roomId);

    let pMap = activeRoomSockets.get(roomId);
    if (!pMap) {
        pMap = new Map();
        activeRoomSockets.set(roomId, pMap);
    }
    let sockSet = pMap.get(participantId);
    if (!sockSet) {
        sockSet = new Set();
        pMap.set(participantId, sockSet);
    }
    sockSet.add(socketId);

    const updated = await TemporaryRoom.findOneAndUpdate(
        { roomId, status: 'active', 'participants.participantId': participantId },
        {
            $set: {
                allDisconnectedAt: null,
                lastActivityAt: new Date(),
                'participants.$.online': true,
                'participants.$.lastSeenAt': new Date()
            }
        },
        { returnDocument: 'after' }
    ).lean();

    if (updated) {
        scheduleRoomExpiry(updated, io);
    }
    return updated;
}

async function markSocketLeft(roomId, participantId, socketId, io = null) {
    if (!roomId || !participantId) return null;

    const pMap = activeRoomSockets.get(roomId);
    if (pMap) {
        const sockSet = pMap.get(participantId);
        if (sockSet) {
            sockSet.delete(socketId);
            if (sockSet.size === 0) {
                pMap.delete(participantId);
            }
        }
        if (pMap.size === 0) {
            activeRoomSockets.delete(roomId);
        }
    }

    const stillOnline = isParticipantOnline(roomId, participantId);
    const updated = await TemporaryRoom.findOneAndUpdate(
        { roomId, status: 'active', 'participants.participantId': participantId },
        {
            $set: {
                'participants.$.online': stillOnline,
                'participants.$.lastSeenAt': new Date()
            }
        },
        { returnDocument: 'after' }
    ).lean().catch(() => null);

    if (updated && getOnlineCount(roomId) === 0) {
        await scheduleGraceCleanup(roomId, io);
    }

    return updated;
}

async function verifyActiveRoomSession(rawSessionToken, expectedRoomId = null, io = null) {
    const decoded = verifyTempSessionToken(rawSessionToken);
    if (!decoded) return null;
    if (expectedRoomId && decoded.roomId !== expectedRoomId) return null;

    const room = await TemporaryRoom.findOne({ roomId: decoded.roomId }).lean();
    if (!room || room.status !== 'active') return null;

    if (new Date(room.expiresAt).getTime() <= Date.now()) {
        await destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
        return null;
    }

    const participant = (room.participants || []).find((p) => p.participantId === decoded.participantId);
    if (!participant || !hashesEqual(participant.sessionTokenHash, hashToken(decoded.jti))) {
        return null;
    }

    return { decoded, room, participant };
}

async function runLifecycleSweep(io = null) {
    try {
        const now = new Date();
        const graceCutoff = new Date(now.getTime() - getGracePeriodMs());

        const staleRooms = await TemporaryRoom.find({
            $or: [
                { status: { $ne: 'active' } },
                { expiresAt: { $lte: now } },
                { allDisconnectedAt: { $ne: null, $lte: graceCutoff } }
            ]
        }).select('roomId status expiresAt allDisconnectedAt').lean();

        for (const room of staleRooms) {
            const isGraceCleanup = Boolean(room.allDisconnectedAt && new Date(room.allDisconnectedAt) <= graceCutoff);
            if (isGraceCleanup && getOnlineCount(room.roomId) > 0) {
                await TemporaryRoom.updateOne({ roomId: room.roomId }, { $set: { allDisconnectedAt: null } });
                continue;
            }
            const reason = room.status === 'ended' ? 'ended' : 'expired';
            await destroyTemporaryRoom({ roomId: room.roomId, reason, io });
        }

        // Remove any orphaned expired temporary messages
        await TemporaryMessage.deleteMany({ expireAt: { $lte: now } }).catch(() => {});

        // Re-arm timers after server restart for still-active rooms
        const activeRooms = await TemporaryRoom.find({
            status: 'active',
            expiresAt: { $gt: now }
        }).select('roomId expiresAt allDisconnectedAt').lean();

        for (const activeRoom of activeRooms) {
            scheduleRoomExpiry(activeRoom, io);
            if (activeRoom.allDisconnectedAt && getOnlineCount(activeRoom.roomId) === 0 && !graceTimers.has(activeRoom.roomId)) {
                const elapsed = Date.now() - new Date(activeRoom.allDisconnectedAt).getTime();
                const remainingGrace = Math.max(250, getGracePeriodMs() - elapsed);
                const t = setTimeout(async () => {
                    graceTimers.delete(activeRoom.roomId);
                    if (getOnlineCount(activeRoom.roomId) === 0) {
                        await destroyTemporaryRoom({ roomId: activeRoom.roomId, reason: 'expired', io });
                    }
                }, remainingGrace);
                if (typeof t.unref === 'function') t.unref();
                graceTimers.set(activeRoom.roomId, t);
            }
        }
    } catch (err) {
        console.error('Temporary room sweep error:', err?.message || err);
    }
}

function startTemporaryRoomSweep(io) {
    stopTemporaryRoomSweep();
    void runLifecycleSweep(io);
    sweepInterval = setInterval(() => {
        void runLifecycleSweep(io);
    }, getSweepIntervalMs());
    if (typeof sweepInterval.unref === 'function') {
        sweepInterval.unref();
    }
}

function stopTemporaryRoomSweep() {
    if (sweepInterval) {
        clearInterval(sweepInterval);
        sweepInterval = null;
    }
    for (const roomId of [...expiryTimers.keys(), ...graceTimers.keys()]) {
        clearRoomTimers(roomId);
    }
}

module.exports = {
    getDefaultTtlMs,
    getGracePeriodMs,
    generateRoomId,
    generateShortCode,
    generateInviteToken,
    generateParticipantId,
    hashToken,
    hashesEqual,
    sanitizeDisplayName,
    sanitizeMessageContent,
    issueTempSessionToken,
    verifyTempSessionToken,
    verifyActiveRoomSession,
    getOnlineCount,
    sanitizeRoomPublic,
    sanitizeTempMessage,
    markSocketJoined,
    markSocketLeft,
    scheduleRoomExpiry,
    destroyTemporaryRoom,
    runLifecycleSweep,
    startTemporaryRoomSweep,
    stopTemporaryRoomSweep
};
