const dns = require('node:dns');
const net = require('node:net');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
require('dotenv').config({ path: path.join(__dirname, '.env') });

if (typeof dns.setDefaultResultOrder === 'function') {
    dns.setDefaultResultOrder('ipv4first');
}
if (/^(1|true|yes)$/i.test(String(process.env.GEMINI_FORCE_IPV4 || '').trim()) && typeof net.setDefaultAutoSelectFamily === 'function') {
    net.setDefaultAutoSelectFamily(false);
}
const http = require('http');
const { Server } = require('socket.io');

// Models, Middleware & Routes
const Message = require('./models/Message');
const Group = require('./models/Group');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const groupRoutes = require('./routes/groupRoutes');
const messageRoutes = require('./routes/messageRoutes');
const aiRoutes = require('./routes/aiRoutes');
const temporaryRoomRoutes = require('./routes/temporaryRoomRoutes');
const {
    resolveUserFromToken,
    canAccessChat
} = require('./middleware/authMiddleware');
const {
    verifyActiveRoomSession,
    startTemporaryRoomSweep
} = require('./services/temporaryRoom.service');
const { registerTemporaryRoomHandlers } = require('./services/temporaryRoomSocket');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const server = http.createServer(app);

// --- 1. Socket.io Setup ---
const corsOrigins = process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(',').map((o) => o.trim()).filter(Boolean)
    : '*';

const io = new Server(server, {
    cors: {
        origin: corsOrigins,
        methods: ['GET', 'POST', 'PUT', 'DELETE'],
        credentials: true
    },
    maxHttpBufferSize: 5e7 // 50 MB limit for images/files
});
app.set('io', io);

// --- 2. Security & Middleware ---
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

app.use(cors({
    origin: corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true
}));
app.use(express.json({ limit: '10mb' }));

// --- 3. Health Check Route ---
app.get('/', (req, res) => {
    res.send('Candy Chat Backend is Running Successfully! 🚀');
});

// --- 4. API Routes ---
app.use('/api/users', userRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/temporary-rooms', temporaryRoomRoutes);

// --- 4b. Debug: Test Brevo Email (preserved) ---
app.get('/api/test-email', async (req, res) => {
    const toEmail = req.query.to;
    if (!toEmail) return res.status(400).json({ message: 'Provide ?to=email param' });
    if (!process.env.BREVO_API_KEY) {
        return res.status(503).json({ success: false, message: 'BREVO_API_KEY is not configured.' });
    }

    try {
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                accept: 'application/json',
                'api-key': process.env.BREVO_API_KEY,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: 'Candy Chat Test', email: process.env.EMAIL_USER || 'harikrdbg121@gmail.com' },
                to: [{ email: toEmail }],
                subject: 'Candy Chat — Test Email',
                htmlContent: '<h2>✅ Brevo API is working!</h2><p>Your OTP emails should work fine now.</p>'
            })
        });

        const responseText = await response.text();
        let parsed;
        try { parsed = JSON.parse(responseText); } catch { parsed = responseText; }

        if (!response.ok) {
            return res.status(response.status).json({
                success: false,
                brevoStatus: response.status,
                brevoResponse: parsed
            });
        }

        return res.status(200).json({
            success: true,
            message: `Test email sent to ${toEmail}! Check your inbox.`,
            brevoStatus: response.status,
            brevoResponse: parsed
        });
    } catch (err) {
        console.error('❌ Test Email Error:', err.message);
        return res.status(500).json({ success: false, error: 'Failed to send test email.' });
    }
});

// --- 5. Socket.io Authentication, Messaging, Receipts & Presence ---
const onlineSocketCounts = new Map(); // userId -> active socket count

function getOnlineUserIds() {
    return Array.from(onlineSocketCounts.keys());
}
app.set('getOnlineUserIds', getOnlineUserIds);

io.use(async (socket, next) => {
    try {
        const permToken =
            socket.handshake.auth?.token ||
            (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '');
        if (permToken) {
            const user = await resolveUserFromToken(permToken);
            if (!user) {
                return next(new Error('Unauthorized socket connection'));
            }
            socket.user = user;
            socket.isTempGuest = false;
            return next();
        }

        const tempToken =
            (typeof socket.handshake.auth?.tempToken === 'string' && socket.handshake.auth.tempToken.trim()) ||
            (typeof socket.handshake.headers?.['x-temp-session'] === 'string' && socket.handshake.headers['x-temp-session'].trim()) ||
            '';
        if (tempToken) {
            const verified = await verifyActiveRoomSession(tempToken, null, io);
            if (!verified) {
                return next(new Error('Unauthorized temporary session'));
            }
            socket.user = null;
            socket.tempSession = verified;
            socket.isTempGuest = true;
            return next();
        }

        return next(new Error('Unauthorized socket connection'));
    } catch {
        return next(new Error('Unauthorized socket connection'));
    }
});

async function emitToChatParticipants(chatId, eventName, payload, excludeSocket = null) {
    if (chatId === 'global') {
        if (excludeSocket) {
            excludeSocket.broadcast.to('global').emit(eventName, payload);
        } else {
            io.to('global').emit(eventName, payload);
        }
        return;
    }

    if (chatId.startsWith('group_')) {
        const groupId = chatId.slice(6);
        const group = await Group.findById(groupId).select('members').lean();
        if (!group || !Array.isArray(group.members)) return;
        for (const member of group.members) {
            const room = `user:${member.toString()}`;
            if (excludeSocket) {
                excludeSocket.to(room).emit(eventName, payload);
            } else {
                io.to(room).emit(eventName, payload);
            }
        }
        return;
    }

    const parts = chatId.split('_');
    for (const participantId of parts) {
        if (excludeSocket) {
            excludeSocket.to(`user:${participantId}`).emit(eventName, payload);
        } else {
            io.to(`user:${participantId}`).emit(eventName, payload);
        }
    }
}
app.set('emitToChatParticipants', emitToChatParticipants);

io.on('connection', (socket) => {
    registerTemporaryRoomHandlers(io, socket);

    if (!socket.user) {
        console.log('🔐 Guest Temp Socket Connected:', socket.id);
        return;
    }

    const userId = socket.user.id;
    console.log('🔥 A User Connected:', socket.id, socket.user.email);

    socket.join('global');
    socket.join(`user:${userId}`);

    onlineSocketCounts.set(userId, (onlineSocketCounts.get(userId) || 0) + 1);
    io.emit('online_users', getOnlineUserIds());

    socket.on('join_room', async (roomId) => {
        if (await canAccessChat(userId, roomId)) {
            socket.join(roomId);
        }
    });

    socket.on('send_message', async (data, ack) => {
        try {
            if (!data || typeof data !== 'object') {
                if (typeof ack === 'function') ack({ ok: false, message: 'Invalid message payload.' });
                return;
            }
            const chatId = typeof data.chatId === 'string' ? data.chatId.trim() : '';
            if (!(await canAccessChat(userId, chatId))) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Unauthorized conversation.' });
                return;
            }

            const text = typeof data.text === 'string' ? data.text.slice(0, 5000) : '';
            const attachment = typeof data.attachment === 'string' ? data.attachment : null;
            if (!text.trim() && !attachment) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Message cannot be empty.' });
                return;
            }

            // Validate replyTo against same chatId if provided
            let replyTo = null;
            if (data.replyTo && typeof data.replyTo === 'object' && typeof data.replyTo.id === 'string') {
                const refMsg = await Message.findOne({ id: data.replyTo.id, chatId }).select('id senderName text attachmentType fileName').lean();
                if (refMsg) {
                    replyTo = {
                        id: refMsg.id,
                        senderName: refMsg.senderName || 'Participant',
                        text: (refMsg.text || '').slice(0, 200),
                        attachmentType: refMsg.attachmentType || null,
                        fileName: refMsg.fileName || null
                    };
                }
            }

            // Compute online participants for immediate deliveredTo receipt
            const deliveredTo = [userId];
            if (chatId.startsWith('group_')) {
                const group = await Group.findById(chatId.slice(6)).select('members').lean();
                for (const m of group?.members || []) {
                    const mid = m.toString();
                    if (onlineSocketCounts.has(mid) && !deliveredTo.includes(mid)) deliveredTo.push(mid);
                }
            } else if (chatId !== 'global') {
                for (const pid of chatId.split('_')) {
                    if (onlineSocketCounts.has(pid) && !deliveredTo.includes(pid)) deliveredTo.push(pid);
                }
            }

            const messagePayload = {
                id: typeof data.id === 'string' && data.id.trim() ? data.id.trim() : Date.now().toString(),
                chatId,
                text,
                sender: 'other',
                senderId: userId,
                senderEmail: socket.user.email,
                senderName: typeof data.senderName === 'string' && data.senderName.trim()
                    ? data.senderName.trim().slice(0, 60)
                    : socket.user.name,
                time: typeof data.time === 'string' && data.time.trim()
                    ? data.time.trim()
                    : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                avatar: typeof data.avatar === 'string' ? data.avatar : socket.user.avatar || '',
                attachment,
                attachmentType: typeof data.attachmentType === 'string' ? data.attachmentType : null,
                fileName: typeof data.fileName === 'string' ? data.fileName.slice(0, 200) : null,
                replyTo,
                reactions: [],
                savedBy: [],
                isPinned: false,
                edited: false,
                deliveredTo,
                readBy: [{ userId, userName: socket.user.name, readAt: new Date() }]
            };

            const newMessage = new Message(messagePayload);
            await newMessage.save();

            await emitToChatParticipants(chatId, 'receive_message', messagePayload, socket);
            if (typeof ack === 'function') ack({ ok: true, message: messagePayload });
        } catch (error) {
            console.log('Socket Send Error:', error);
            if (typeof ack === 'function') ack({ ok: false, message: 'Failed to send message.' });
        }
    });

    socket.on('mark_read', async (chatId) => {
        try {
            if (!(await canAccessChat(userId, chatId))) return;
            const readAt = new Date();
            const result = await Message.updateMany(
                {
                    chatId,
                    senderId: { $ne: userId },
                    'readBy.userId': { $ne: userId }
                },
                {
                    $addToSet: { deliveredTo: userId },
                    $push: { readBy: { userId, userName: socket.user.name, readAt } }
                }
            );
            if (result.modifiedCount > 0) {
                await emitToChatParticipants(chatId, 'messages_read', {
                    chatId,
                    readerId: userId,
                    readerName: socket.user.name,
                    readAt
                }, socket);
            }
        } catch (error) {
            console.log('Socket Mark Read Error:', error);
        }
    });

    socket.on('edit_message', async ({ messageId, text } = {}, ack) => {
        try {
            if (!messageId || typeof messageId !== 'string') return;
            const msg = await Message.findOne({ id: messageId });
            if (!msg || !(await canAccessChat(userId, msg.chatId))) return;
            if (msg.senderId && msg.senderId !== userId) return;

            const cleanText = typeof text === 'string' ? text.trim().slice(0, 5000) : '';
            if (!cleanText && !msg.attachment) {
                if (typeof ack === 'function') ack({ ok: false, message: 'Message cannot be empty.' });
                return;
            }

            msg.text = cleanText;
            msg.edited = true;
            msg.editedAt = new Date();
            await msg.save();

            const payload = {
                id: msg.id,
                chatId: msg.chatId,
                text: msg.text,
                edited: true,
                editedAt: msg.editedAt
            };
            await emitToChatParticipants(msg.chatId, 'message_edited', payload);
            if (typeof ack === 'function') ack({ ok: true, ...payload });
        } catch (error) {
            console.log('Socket Edit Error:', error);
            if (typeof ack === 'function') ack({ ok: false, message: 'Failed to edit message.' });
        }
    });

    socket.on('toggle_reaction', async ({ messageId, emoji } = {}) => {
        try {
            if (!messageId || typeof messageId !== 'string') return;
            const cleanEmoji = typeof emoji === 'string' ? emoji.trim().slice(0, 16) : '';
            if (!cleanEmoji) return;

            const msg = await Message.findOne({ id: messageId });
            if (!msg || !(await canAccessChat(userId, msg.chatId))) return;

            const idx = (msg.reactions || []).findIndex((r) => r.userId === userId && r.emoji === cleanEmoji);
            if (idx >= 0) msg.reactions.splice(idx, 1);
            else msg.reactions.push({ emoji: cleanEmoji, userId, userName: socket.user.name });
            await msg.save();

            await emitToChatParticipants(msg.chatId, 'message_reacted', {
                id: msg.id,
                chatId: msg.chatId,
                reactions: msg.reactions
            });
        } catch (error) {
            console.log('Socket Reaction Error:', error);
        }
    });

    socket.on('toggle_pin', async ({ messageId } = {}) => {
        try {
            if (!messageId || typeof messageId !== 'string') return;
            const msg = await Message.findOne({ id: messageId });
            if (!msg || !(await canAccessChat(userId, msg.chatId))) return;

            msg.isPinned = !msg.isPinned;
            if (msg.isPinned) {
                msg.pinnedBy = { id: userId, name: socket.user.name };
                msg.pinnedAt = new Date();
            } else {
                msg.pinnedBy = undefined;
                msg.pinnedAt = undefined;
            }
            await msg.save();

            await emitToChatParticipants(msg.chatId, 'message_pinned', {
                id: msg.id,
                chatId: msg.chatId,
                isPinned: msg.isPinned,
                pinnedBy: msg.pinnedBy || null,
                pinnedAt: msg.pinnedAt || null
            });
        } catch (error) {
            console.log('Socket Pin Error:', error);
        }
    });

    socket.on('delete_message', async (messageId) => {
        try {
            if (!messageId || typeof messageId !== 'string') return;
            const msg = await Message.findOne({ id: messageId });
            if (!msg) return;
            if (!(await canAccessChat(userId, msg.chatId))) return;

            // Only allow message owner (or any participant for legacy messages lacking senderId) to delete
            if (msg.senderId && msg.senderId !== userId) return;

            await Message.deleteOne({ _id: msg._id });
            await emitToChatParticipants(msg.chatId, 'message_deleted', { id: messageId, chatId: msg.chatId });
        } catch (error) {
            console.log('Socket Delete Error:', error);
        }
    });

    socket.on('typing', async (roomId) => {
        if (!(await canAccessChat(userId, roomId))) return;
        await emitToChatParticipants(roomId, 'user_typing', {
            roomId,
            userId,
            userName: socket.user.name
        }, socket);
    });

    socket.on('stop_typing', async (roomId) => {
        if (!(await canAccessChat(userId, roomId))) return;
        await emitToChatParticipants(roomId, 'user_stopped_typing', {
            roomId,
            userId
        }, socket);
    });

    socket.on('clear_chat', async (chatId) => {
        try {
            if (!(await canAccessChat(userId, chatId))) return;
            await Message.deleteMany({ chatId });
            await emitToChatParticipants(chatId, 'chat_cleared', chatId);
        } catch (error) {
            console.log('Socket Clear Error:', error);
        }
    });

    socket.on('disconnect', () => {
        console.log('❌ User Disconnected:', socket.id);
        const remaining = (onlineSocketCounts.get(userId) || 1) - 1;
        if (remaining <= 0) {
            onlineSocketCounts.delete(userId);
        } else {
            onlineSocketCounts.set(userId, remaining);
        }
        io.emit('online_users', getOnlineUserIds());
    });
});

// --- 7. Database & Server Start ---
if (!process.env.JWT_SECRET) {
    console.warn('⚠️ JWT_SECRET is not set in backend/.env. Authentication tokens will fail until configured.');
}

if (!process.env.MONGO_URI) {
    console.error('❌ MONGO_URI is not set in backend/.env. Copy backend/.env.example to backend/.env and configure your MongoDB connection string.');
} else {
    mongoose.connect(process.env.MONGO_URI)
        .then(() => {
            console.log('✅ MongoDB Connected Successfully');
            startTemporaryRoomSweep(io);
        })
        .catch((err) => console.log('❌ MongoDB Connection Error:', err));
}

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
