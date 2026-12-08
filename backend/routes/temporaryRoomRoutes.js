const express = require('express');
const TemporaryRoom = require('../models/TemporaryRoom');
const TemporaryMessage = require('../models/TemporaryMessage');
const { authenticateToken, resolveUserFromToken } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');
const {
    getDefaultTtlMs,
    generateRoomId,
    generateShortCode,
    generateInviteToken,
    generateParticipantId,
    hashToken,
    sanitizeDisplayName,
    issueTempSessionToken,
    verifyActiveRoomSession,
    sanitizeRoomPublic,
    sanitizeTempMessage,
    scheduleRoomExpiry,
    destroyTemporaryRoom
} = require('../services/temporaryRoom.service');

const router = express.Router();

const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const SAFE_ROOM_ID_PATTERN = /^temp_[a-f0-9]{16,64}$/i;
const SAFE_CODE_PATTERN = /^(?:TC-?)?([A-Fa-f0-9]{6,8})$/;

const createRoomLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 15,
    keyPrefix: 'temp_create',
    message: 'Too many temporary rooms created. Please wait a minute and try again.'
});

const validateInviteLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 40,
    keyPrefix: 'temp_validate',
    message: 'Too many invitation checks. Please wait a moment and try again.'
});

const lookupByCodeLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 15,
    keyPrefix: 'temp_lookup_code',
    message: 'Too many Room ID attempts. Please wait a minute before trying again.'
});

const joinRoomLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'temp_join',
    message: 'Too many join attempts. Please wait a moment and try again.'
});

function normalizeRoomCode(raw = '') {
    const cleaned = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    const match = cleaned.match(SAFE_CODE_PATTERN);
    return match ? `TC-${match[1]}` : '';
}

async function resolveRoomByIdentifier(rawIdentifier, lean = false) {
    const raw = typeof rawIdentifier === 'string' ? rawIdentifier.trim() : '';
    if (!raw) return null;

    let query = null;
    if (SAFE_ROOM_ID_PATTERN.test(raw)) {
        query = { roomId: raw };
    } else {
        const normalizedCode = normalizeRoomCode(raw);
        if (normalizedCode) {
            query = { shortCode: normalizedCode, status: 'active' };
        } else if (SAFE_TOKEN_PATTERN.test(raw)) {
            query = { inviteTokenHash: hashToken(raw) };
        }
    }

    if (!query) return null;
    const op = TemporaryRoom.findOne(query);
    return lean ? op.lean() : op;
}

async function resolveOptionalPermanentUser(req) {
    try {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Bearer ')) return null;
        const token = authHeader.slice(7).trim();
        return await resolveUserFromToken(token);
    } catch {
        return null;
    }
}

function extractTempSessionToken(req) {
    const headerToken = typeof req.headers['x-temp-session'] === 'string' ? req.headers['x-temp-session'].trim() : '';
    if (headerToken) return headerToken;
    const bodyToken = typeof req.body?.sessionToken === 'string' ? req.body.sessionToken.trim() : '';
    if (bodyToken) return bodyToken;
    return '';
}

// 1. Create a new temporary private chatroom (authenticated creator only)
router.post('/', authenticateToken, createRoomLimiter, async (req, res) => {
    try {
        const io = req.app.get('io');
        const requestedMinutes = Number(req.body?.lifetimeMinutes);
        const ttlMs = Number.isFinite(requestedMinutes) && requestedMinutes >= 5 && requestedMinutes <= 120
            ? Math.round(requestedMinutes * 60 * 1000)
            : getDefaultTtlMs();

        const now = new Date();
        const expiresAt = new Date(now.getTime() + ttlMs);
        const roomId = generateRoomId();
        let shortCode = generateShortCode();
        for (let attempt = 0; attempt < 6; attempt += 1) {
            const exists = await TemporaryRoom.exists({ shortCode, status: 'active' });
            if (!exists) break;
            shortCode = generateShortCode();
        }
        const rawInviteToken = generateInviteToken();
        const inviteTokenHash = hashToken(rawInviteToken);

        const participantId = generateParticipantId('usr');
        const creatorDisplayName = sanitizeDisplayName(req.user.name, 40) || 'Host';
        const { token: sessionToken, sessionTokenHash } = issueTempSessionToken({
            roomId,
            participantId,
            role: 'creator',
            isGuest: false,
            expiresAt
        });

        const created = await TemporaryRoom.create({
            roomId,
            shortCode,
            creatorId: req.user.id,
            creatorName: creatorDisplayName,
            inviteTokenHash,
            maxParticipants: 2,
            participants: [
                {
                    participantId,
                    userId: req.user.id,
                    displayName: creatorDisplayName,
                    avatar: req.user.avatar || '',
                    role: 'creator',
                    isGuest: false,
                    sessionTokenHash,
                    online: false,
                    joinedAt: now,
                    lastSeenAt: now
                }
            ],
            status: 'active',
            createdAt: now,
            expiresAt,
            lastActivityAt: now,
            allDisconnectedAt: null
        });

        scheduleRoomExpiry(created, io);

        return res.status(201).json({
            room: sanitizeRoomPublic(created),
            inviteToken: rawInviteToken,
            sessionToken,
            participant: {
                participantId,
                displayName: creatorDisplayName,
                avatar: req.user.avatar || '',
                role: 'creator',
                isGuest: false
            }
        });
    } catch (error) {
        console.error('Create temporary room error:', error?.message || error);
        return res.status(500).json({ message: 'Failed to create temporary chatroom.' });
    }
});

// 2. List currently active temporary rooms created or joined by the authenticated user
router.get('/active/me', authenticateToken, async (req, res) => {
    try {
        const io = req.app.get('io');
        const now = new Date();
        const rooms = await TemporaryRoom.find({
            status: 'active',
            $or: [
                { creatorId: req.user.id },
                { 'participants.userId': req.user.id }
            ]
        }).sort({ createdAt: -1 }).lean();

        const active = [];
        for (const room of rooms) {
            if (new Date(room.expiresAt) <= now) {
                await destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
                continue;
            }
            const self = (room.participants || []).find((p) => p.userId === req.user.id);
            active.push({
                room: sanitizeRoomPublic(room),
                isCreator: room.creatorId === req.user.id,
                participantId: self?.participantId || null
            });
        }

        return res.status(200).json({ rooms: active });
    } catch (error) {
        console.error('List active temporary rooms error:', error?.message || error);
        return res.status(500).json({ message: 'Failed to load active temporary rooms.' });
    }
});

// 3. Re-issue an authenticated creator/participant session for their active temporary room
router.post('/room/:roomId/resume', authenticateToken, async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!SAFE_ROOM_ID_PATTERN.test(roomId)) {
            return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'Temporary chatroom not found.' });
        }

        const io = req.app.get('io');
        const room = await TemporaryRoom.findOne({ roomId });
        if (!room || room.status !== 'active') {
            return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'This temporary chat has ended.' });
        }
        if (new Date(room.expiresAt).getTime() <= Date.now()) {
            await destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
            return res.status(410).json({ code: 'TEMP_ROOM_EXPIRED', message: 'This temporary chat has expired.' });
        }

        const participant = (room.participants || []).find((p) => p.userId === req.user.id);
        if (!participant) {
            return res.status(403).json({ message: 'Access denied to this temporary chatroom.' });
        }

        const { token: sessionToken, sessionTokenHash } = issueTempSessionToken({
            roomId: room.roomId,
            participantId: participant.participantId,
            role: participant.role,
            isGuest: false,
            expiresAt: room.expiresAt
        });
        participant.sessionTokenHash = sessionTokenHash;
        participant.lastSeenAt = new Date();
        room.allDisconnectedAt = null;
        await room.save();

        const messages = await TemporaryMessage.find({ roomId: room.roomId })
            .sort({ timestamp: 1, _id: 1 })
            .lean();

        return res.status(200).json({
            room: sanitizeRoomPublic(room),
            participant: {
                participantId: participant.participantId,
                displayName: participant.displayName,
                avatar: participant.avatar || '',
                role: participant.role,
                isGuest: false
            },
            sessionToken,
            messages: messages.map(sanitizeTempMessage)
        });
    } catch (error) {
        console.error('Resume temporary room error:', error?.message || error);
        return res.status(500).json({ message: 'Unable to resume temporary chatroom.' });
    }
});

// 4. Fetch messages strictly for an authorized active participant of a temporary room
router.get('/room/:roomId/messages', async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!SAFE_ROOM_ID_PATTERN.test(roomId)) {
            return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'This temporary chat has ended or does not exist.' });
        }

        const io = req.app.get('io');
        const tempSessionToken = extractTempSessionToken(req);
        let authorizedRoom = null;

        if (tempSessionToken) {
            const verified = await verifyActiveRoomSession(tempSessionToken, roomId, io);
            if (verified) authorizedRoom = verified.room;
        }

        if (!authorizedRoom) {
            const authUser = await resolveOptionalPermanentUser(req);
            if (authUser) {
                const room = await TemporaryRoom.findOne({ roomId }).lean();
                if (!room || room.status !== 'active') {
                    return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'This temporary chat has ended or no longer exists.' });
                }
                if (new Date(room.expiresAt).getTime() <= Date.now()) {
                    await destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
                    return res.status(410).json({ code: 'TEMP_ROOM_EXPIRED', message: 'This temporary chat has expired.' });
                }
                const isMember = (room.participants || []).some((p) => p.userId === authUser.id);
                if (!isMember) {
                    return res.status(403).json({ message: 'Access denied to this temporary chatroom.' });
                }
                authorizedRoom = room;
            }
        }

        if (!authorizedRoom) {
            const existing = await TemporaryRoom.findOne({ roomId }).select('status expiresAt').lean();
            if (!existing || existing.status !== 'active') {
                return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'This temporary chat has ended or no longer exists.' });
            }
            if (new Date(existing.expiresAt).getTime() <= Date.now()) {
                await destroyTemporaryRoom({ roomId, reason: 'expired', io });
                return res.status(410).json({ code: 'TEMP_ROOM_EXPIRED', message: 'This temporary chat has expired.' });
            }
            return res.status(401).json({ message: 'Valid temporary room session required.' });
        }

        const messages = await TemporaryMessage.find({ roomId })
            .sort({ timestamp: 1, _id: 1 })
            .lean();

        return res.status(200).json({
            room: sanitizeRoomPublic(authorizedRoom),
            messages: messages.map(sanitizeTempMessage)
        });
    } catch (error) {
        console.error('Fetch temporary messages error:', error?.message || error);
        return res.status(500).json({ message: 'Failed to load temporary room messages.' });
    }
});

async function respondWithRoomPreview(req, res, room, notFoundMessage) {
    const io = req.app.get('io');
    if (!room || room.status === 'ended') {
        return res.status(404).json({
            code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND',
            message: notFoundMessage
        });
    }
    if (room.status === 'expired' || new Date(room.expiresAt).getTime() <= Date.now()) {
        await destroyTemporaryRoom({ roomId: room.roomId, reason: 'expired', io });
        return res.status(410).json({
            code: 'TEMP_ROOM_EXPIRED',
            message: 'This temporary chat has expired and all messages were permanently deleted.'
        });
    }

    let viewerParticipant = null;
    const tempToken = extractTempSessionToken(req);
    if (tempToken) {
        const verified = await verifyActiveRoomSession(tempToken, room.roomId, io);
        if (verified) viewerParticipant = verified.participant;
    }

    const authUser = await resolveOptionalPermanentUser(req);
    if (!viewerParticipant && authUser) {
        viewerParticipant = (room.participants || []).find((p) => p.userId === authUser.id) || null;
    }

    return res.status(200).json({
        room: sanitizeRoomPublic(room, false),
        viewer: {
            isAuthenticated: Boolean(authUser),
            isParticipant: Boolean(viewerParticipant),
            role: viewerParticipant?.role || null,
            participantId: viewerParticipant?.participantId || null,
            displayName: viewerParticipant?.displayName || (authUser ? authUser.name : '')
        }
    });
}

async function handleJoinExistingRoom(req, res, existingRoom, notFoundMessage) {
    const io = req.app.get('io');
    if (!existingRoom || existingRoom.status === 'ended') {
        return res.status(404).json({
            code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND',
            message: notFoundMessage
        });
    }
    if (existingRoom.status === 'expired' || new Date(existingRoom.expiresAt).getTime() <= Date.now()) {
        await destroyTemporaryRoom({ roomId: existingRoom.roomId, reason: 'expired', io });
        return res.status(410).json({
            code: 'TEMP_ROOM_EXPIRED',
            message: 'This temporary chat has expired and was permanently deleted.'
        });
    }

    // Case A: Reconnect an existing scoped session for this exact room
    const tempSessionToken = extractTempSessionToken(req);
    if (tempSessionToken) {
        const verified = await verifyActiveRoomSession(tempSessionToken, existingRoom.roomId, io);
        if (verified) {
            const { room: verifiedRoom, participant } = verified;
            const messages = await TemporaryMessage.find({ roomId: verifiedRoom.roomId })
                .sort({ timestamp: 1, _id: 1 })
                .lean();

            return res.status(200).json({
                room: sanitizeRoomPublic(verifiedRoom),
                participant: {
                    participantId: participant.participantId,
                    displayName: participant.displayName,
                    avatar: participant.avatar || '',
                    role: participant.role,
                    isGuest: Boolean(participant.isGuest)
                },
                sessionToken: tempSessionToken,
                messages: messages.map(sanitizeTempMessage)
            });
        }
    }

    // Case B: Authenticated Candy Chat user already participating (creator or invited user rejoining)
    const authUser = await resolveOptionalPermanentUser(req);
    if (authUser) {
        const existingMember = (existingRoom.participants || []).find((p) => p.userId === authUser.id);
        if (existingMember) {
            const { token: refreshedToken, sessionTokenHash } = issueTempSessionToken({
                roomId: existingRoom.roomId,
                participantId: existingMember.participantId,
                role: existingMember.role,
                isGuest: false,
                expiresAt: existingRoom.expiresAt
            });
            existingMember.sessionTokenHash = sessionTokenHash;
            existingMember.lastSeenAt = new Date();
            existingRoom.allDisconnectedAt = null;
            await existingRoom.save();

            const messages = await TemporaryMessage.find({ roomId: existingRoom.roomId })
                .sort({ timestamp: 1, _id: 1 })
                .lean();

            return res.status(200).json({
                room: sanitizeRoomPublic(existingRoom),
                participant: {
                    participantId: existingMember.participantId,
                    displayName: existingMember.displayName,
                    avatar: existingMember.avatar || '',
                    role: existingMember.role,
                    isGuest: false
                },
                sessionToken: refreshedToken,
                messages: messages.map(sanitizeTempMessage)
            });
        }
    }

    // Case C: New participant joining -> validate displayName & enforce participant limit atomically
    const requestedName = sanitizeDisplayName(req.body?.displayName, 40);
    const displayName = authUser
        ? (requestedName || sanitizeDisplayName(authUser.name, 40) || 'Member')
        : requestedName;

    if (!displayName) {
        return res.status(400).json({ message: 'Please enter a display name (1–40 characters) to join.' });
    }

    const participantId = generateParticipantId(authUser ? 'usr' : 'guest');
    const isGuest = !authUser;
    const { token: newSessionToken, sessionTokenHash } = issueTempSessionToken({
        roomId: existingRoom.roomId,
        participantId,
        role: 'participant',
        isGuest,
        expiresAt: existingRoom.expiresAt
    });

    const now = new Date();
    const participantDoc = {
        participantId,
        userId: authUser ? authUser.id : null,
        displayName,
        avatar: authUser ? (authUser.avatar || '') : '',
        role: 'participant',
        isGuest,
        sessionTokenHash,
        online: false,
        joinedAt: now,
        lastSeenAt: now
    };

    const atomicQuery = {
        roomId: existingRoom.roomId,
        status: 'active',
        expiresAt: { $gt: now },
        $expr: { $lt: [{ $size: '$participants' }, '$maxParticipants'] }
    };
    if (authUser) {
        atomicQuery['participants.userId'] = { $ne: authUser.id };
    }

    const updatedRoom = await TemporaryRoom.findOneAndUpdate(
        atomicQuery,
        {
            $push: { participants: participantDoc },
            $set: { lastActivityAt: now, allDisconnectedAt: null }
        },
        { returnDocument: 'after' }
    );

    if (!updatedRoom) {
        const latest = await TemporaryRoom.findOne({ roomId: existingRoom.roomId }).lean();
        if (!latest || latest.status !== 'active') {
            return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'This temporary chat has ended.' });
        }
        if (new Date(latest.expiresAt).getTime() <= Date.now()) {
            await destroyTemporaryRoom({ roomId: latest.roomId, reason: 'expired', io });
            return res.status(410).json({ code: 'TEMP_ROOM_EXPIRED', message: 'This temporary chat has expired.' });
        }
        return res.status(409).json({
            code: 'TEMP_ROOM_FULL',
            message: 'This temporary chatroom already has the maximum number of participants.'
        });
    }

    const messages = await TemporaryMessage.find({ roomId: updatedRoom.roomId })
        .sort({ timestamp: 1, _id: 1 })
        .lean();

    return res.status(200).json({
        room: sanitizeRoomPublic(updatedRoom),
        participant: {
            participantId,
            displayName,
            avatar: participantDoc.avatar,
            role: 'participant',
            isGuest
        },
        sessionToken: newSessionToken,
        messages: messages.map(sanitizeTempMessage)
    });
}

// 5a. Lookup temporary room by Room ID / Code / Token (rate-limited for short codes)
router.get('/lookup/:identifier', lookupByCodeLimiter, async (req, res) => {
    try {
        const room = await resolveRoomByIdentifier(req.params.identifier, true);
        return await respondWithRoomPreview(
            req,
            res,
            room,
            'No active temporary chat matches that Room ID, or the room has already ended.'
        );
    } catch (error) {
        console.error('Lookup temporary room error:', error?.message || error);
        return res.status(500).json({ message: 'Unable to look up Room ID.' });
    }
});

// 5b. Join or reconnect via Room ID / Code / Token
router.post('/lookup/:identifier/join', lookupByCodeLimiter, async (req, res) => {
    try {
        const existingRoom = await resolveRoomByIdentifier(req.params.identifier, false);
        return await handleJoinExistingRoom(
            req,
            res,
            existingRoom,
            'No active temporary chat matches that Room ID, or the room has already ended.'
        );
    } catch (error) {
        console.error('Join temporary room by ID error:', error?.message || error);
        return res.status(500).json({ message: 'Unable to join temporary chatroom.' });
    }
});

// 5. Validate an invitation token and return safe public room preview metadata
router.get('/:token', validateInviteLimiter, async (req, res) => {
    try {
        const rawToken = typeof req.params.token === 'string' ? req.params.token.trim() : '';
        if (!SAFE_TOKEN_PATTERN.test(rawToken)) {
            return res.status(404).json({
                code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND',
                message: 'This temporary chat has ended or the invitation link is invalid.'
            });
        }

        const room = await TemporaryRoom.findOne({ inviteTokenHash: hashToken(rawToken) }).lean();
        return await respondWithRoomPreview(
            req,
            res,
            room,
            'This temporary chat has ended or the invitation link is invalid.'
        );
    } catch (error) {
        console.error('Validate temporary invite error:', error?.message || error);
        return res.status(500).json({ message: 'Unable to validate invitation link.' });
    }
});

// 6. Join or reconnect to a temporary room via invitation link (authenticated or guest)
router.post('/:token/join', joinRoomLimiter, async (req, res) => {
    try {
        const rawToken = typeof req.params.token === 'string' ? req.params.token.trim() : '';
        if (!SAFE_TOKEN_PATTERN.test(rawToken)) {
            return res.status(404).json({
                code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND',
                message: 'This temporary chat has ended or the invitation link is invalid.'
            });
        }

        const existingRoom = await TemporaryRoom.findOne({ inviteTokenHash: hashToken(rawToken) });
        return await handleJoinExistingRoom(
            req,
            res,
            existingRoom,
            'This temporary chat has ended or the invitation link is invalid.'
        );
    } catch (error) {
        console.error('Join temporary room error:', error?.message || error);
        return res.status(500).json({ message: 'Unable to join temporary chatroom.' });
    }
});

// 7. Creator-only immediate termination and permanent data deletion
router.post('/:roomId/end', authenticateToken, async (req, res) => {
    try {
        const { roomId } = req.params;
        if (!SAFE_ROOM_ID_PATTERN.test(roomId)) {
            return res.status(404).json({ code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND', message: 'Temporary chatroom not found.' });
        }

        const io = req.app.get('io');
        const room = await TemporaryRoom.findOne({ roomId }).select('roomId creatorId status').lean();
        if (!room || room.status === 'ended') {
            return res.status(404).json({
                code: 'TEMP_ROOM_ENDED_OR_NOT_FOUND',
                message: 'Temporary chatroom not found or already ended.'
            });
        }

        if (room.creatorId !== req.user.id) {
            return res.status(403).json({
                message: 'Only the room creator can end and delete this temporary chat.'
            });
        }

        await destroyTemporaryRoom({
            roomId,
            reason: 'ended',
            io,
            actorName: req.user.name
        });

        return res.status(200).json({
            ok: true,
            roomId,
            message: 'This temporary chat has ended.'
        });
    } catch (error) {
        console.error('End temporary room error:', error?.message || error);
        return res.status(500).json({ message: 'Failed to end temporary chatroom.' });
    }
});

module.exports = router;
