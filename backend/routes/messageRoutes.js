const express = require('express');
const Message = require('../models/Message');
const { authenticateToken, authorizeChatAccess, canAccessChat } = require('../middleware/authMiddleware');

const router = express.Router();

function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

router.use(authenticateToken);

// 1. Fetch all messages saved/bookmarked by the current user
router.get('/saved/list', async (req, res) => {
    try {
        const docs = await Message.find({ savedBy: req.user.id })
            .sort({ createdAt: -1 })
            .limit(100)
            .lean();

        const accessible = [];
        for (const msg of docs) {
            if (await canAccessChat(req.user.id, msg.chatId)) {
                accessible.push(msg);
            }
        }
        return res.status(200).json(accessible);
    } catch (error) {
        console.error('Fetch saved messages error:', error);
        return res.status(500).json({ message: 'Failed to load saved messages.' });
    }
});

// 2. Forward a message to one or more authorized conversations
router.post('/forward', async (req, res) => {
    try {
        const { messageId, targetChatIds } = req.body || {};
        if (!messageId || typeof messageId !== 'string') {
            return res.status(400).json({ message: 'Valid messageId is required.' });
        }
        if (!Array.isArray(targetChatIds) || targetChatIds.length === 0) {
            return res.status(400).json({ message: 'Select at least one target conversation.' });
        }

        const source = await Message.findOne({ id: messageId }).lean();
        if (!source) {
            return res.status(404).json({ message: 'Source message not found.' });
        }
        if (!(await canAccessChat(req.user.id, source.chatId))) {
            return res.status(403).json({ message: 'Access denied to source message.' });
        }

        const uniqueTargets = [...new Set(
            targetChatIds
                .map((id) => (typeof id === 'string' ? id.trim() : ''))
                .filter(Boolean)
        )].slice(0, 10);

        for (const targetId of uniqueTargets) {
            if (!(await canAccessChat(req.user.id, targetId))) {
                return res.status(403).json({ message: 'Access denied to one of the selected conversations.' });
            }
        }

        const io = req.app.get('io');
        const emitToChat = req.app.get('emitToChatParticipants');
        const getOnlineIds = req.app.get('getOnlineUserIds');
        const onlineSet = new Set(typeof getOnlineIds === 'function' ? getOnlineIds() : []);

        const forwardedMessages = [];
        const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        for (let i = 0; i < uniqueTargets.length; i += 1) {
            const targetChatId = uniqueTargets[i];
            const deliveredTo = [req.user.id];
            if (!targetChatId.startsWith('group_') && targetChatId !== 'global') {
                for (const pid of targetChatId.split('_')) {
                    if (onlineSet.has(pid) && !deliveredTo.includes(pid)) deliveredTo.push(pid);
                }
            }

            const payload = {
                id: `${Date.now()}_fwd_${i}_${Math.random().toString(36).slice(2, 6)}`,
                chatId: targetChatId,
                text: source.text || '',
                sender: 'other',
                senderId: req.user.id,
                senderEmail: req.user.email,
                senderName: req.user.name,
                time: timeStr,
                avatar: req.user.avatar || '',
                attachment: source.attachment || null,
                attachmentType: source.attachmentType || null,
                fileName: source.fileName || null,
                isForwarded: true,
                forwardedFrom: {
                    senderName: source.senderName || source.senderEmail || 'Participant'
                },
                reactions: [],
                savedBy: [],
                deliveredTo,
                readBy: [{ userId: req.user.id, userName: req.user.name, readAt: new Date() }]
            };

            const created = await Message.create(payload);
            const savedObj = created.toObject();
            forwardedMessages.push(savedObj);

            if (io && typeof emitToChat === 'function') {
                await emitToChat(targetChatId, 'receive_message', savedObj, null);
            }
        }

        return res.status(201).json({ forwardedMessages });
    } catch (error) {
        console.error('Forward message error:', error);
        return res.status(500).json({ message: 'Failed to forward message.' });
    }
});

// 3. Advanced Message Search within an authorized conversation
router.get('/:chatId/search', authorizeChatAccess, async (req, res) => {
    try {
        const { chatId } = req.params;
        const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
        const filter = typeof req.query.filter === 'string' ? req.query.filter.trim().toLowerCase() : 'all';
        const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
        const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';

        const query = { chatId };

        if (q) {
            const safeRegex = new RegExp(escapeRegex(q), 'i');
            query.$or = [
                { text: safeRegex },
                { fileName: safeRegex },
                { senderName: safeRegex }
            ];
        }

        if (filter === 'media') {
            query.attachment = { $exists: true, $nin: [null, ''] };
        } else if (filter === 'links') {
            query.text = /https?:\/\/\S+/i;
        } else if (filter === 'mine') {
            query.senderId = req.user.id;
        } else if (filter === 'others') {
            query.senderId = { $ne: req.user.id };
        } else if (filter === 'pinned') {
            query.isPinned = true;
        } else if (filter === 'saved') {
            query.savedBy = req.user.id;
        }

        if (dateFrom || dateTo) {
            query.createdAt = {};
            if (dateFrom) {
                const start = new Date(dateFrom);
                if (!Number.isNaN(start.getTime())) query.createdAt.$gte = start;
            }
            if (dateTo) {
                const end = new Date(dateTo);
                if (!Number.isNaN(end.getTime())) {
                    end.setHours(23, 59, 59, 999);
                    query.createdAt.$lte = end;
                }
            }
            if (Object.keys(query.createdAt).length === 0) delete query.createdAt;
        }

        const results = await Message.find(query)
            .sort({ createdAt: -1, _id: -1 })
            .limit(100)
            .lean();

        return res.status(200).json(results);
    } catch (error) {
        console.error('Search messages error:', error);
        return res.status(500).json({ message: 'Failed to search messages.' });
    }
});

// 4. Mark messages in a conversation as read by current user
router.post('/:chatId/read', authorizeChatAccess, async (req, res) => {
    try {
        const { chatId } = req.params;
        const readAt = new Date();
        await Message.updateMany(
            {
                chatId,
                senderId: { $ne: req.user.id },
                'readBy.userId': { $ne: req.user.id }
            },
            {
                $addToSet: { deliveredTo: req.user.id },
                $push: { readBy: { userId: req.user.id, userName: req.user.name, readAt } }
            }
        );

        const emitToChat = req.app.get('emitToChatParticipants');
        if (typeof emitToChat === 'function') {
            await emitToChat(chatId, 'messages_read', {
                chatId,
                readerId: req.user.id,
                readerName: req.user.name,
                readAt
            }, null);
        }

        return res.status(200).json({ ok: true, readAt });
    } catch (error) {
        console.error('Mark read error:', error);
        return res.status(500).json({ message: 'Failed to update read receipts.' });
    }
});

// 5. Message History API (preserved URL & sorting)
router.get('/:chatId', authorizeChatAccess, async (req, res) => {
    try {
        const messages = await Message.find({ chatId: req.params.chatId }).sort({ createdAt: 1, _id: 1 });
        return res.status(200).json(messages);
    } catch (error) {
        return res.status(500).json({ error: 'Failed to fetch messages' });
    }
});

// 6. Edit own message
router.put('/:messageId', async (req, res) => {
    try {
        const { messageId } = req.params;
        const cleanText = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 5000) : '';
        const msg = await Message.findOne({ id: messageId });
        if (!msg) return res.status(404).json({ message: 'Message not found.' });
        if (!(await canAccessChat(req.user.id, msg.chatId))) {
            return res.status(403).json({ message: 'Access denied.' });
        }
        if (msg.senderId && msg.senderId !== req.user.id) {
            return res.status(403).json({ message: 'You can only edit your own messages.' });
        }
        if (!cleanText && !msg.attachment) {
            return res.status(400).json({ message: 'Edited message cannot be empty.' });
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
        const emitToChat = req.app.get('emitToChatParticipants');
        if (typeof emitToChat === 'function') {
            await emitToChat(msg.chatId, 'message_edited', payload, null);
        }

        return res.status(200).json(payload);
    } catch (error) {
        console.error('Edit message error:', error);
        return res.status(500).json({ message: 'Failed to edit message.' });
    }
});

// 7. Toggle reaction on a message
router.post('/:messageId/react', async (req, res) => {
    try {
        const { messageId } = req.params;
        const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 16) : '';
        if (!emoji) return res.status(400).json({ message: 'Emoji reaction is required.' });

        const msg = await Message.findOne({ id: messageId });
        if (!msg) return res.status(404).json({ message: 'Message not found.' });
        if (!(await canAccessChat(req.user.id, msg.chatId))) {
            return res.status(403).json({ message: 'Access denied.' });
        }

        const existingIdx = (msg.reactions || []).findIndex(
            (r) => r.userId === req.user.id && r.emoji === emoji
        );
        if (existingIdx >= 0) {
            msg.reactions.splice(existingIdx, 1);
        } else {
            msg.reactions.push({ emoji, userId: req.user.id, userName: req.user.name });
        }
        await msg.save();

        const payload = {
            id: msg.id,
            chatId: msg.chatId,
            reactions: msg.reactions
        };
        const emitToChat = req.app.get('emitToChatParticipants');
        if (typeof emitToChat === 'function') {
            await emitToChat(msg.chatId, 'message_reacted', payload, null);
        }

        return res.status(200).json(payload);
    } catch (error) {
        console.error('Reaction error:', error);
        return res.status(500).json({ message: 'Failed to update reaction.' });
    }
});

// 8. Pin / Unpin message in conversation
router.post('/:messageId/pin', async (req, res) => {
    try {
        const { messageId } = req.params;
        const msg = await Message.findOne({ id: messageId });
        if (!msg) return res.status(404).json({ message: 'Message not found.' });
        if (!(await canAccessChat(req.user.id, msg.chatId))) {
            return res.status(403).json({ message: 'Access denied.' });
        }

        msg.isPinned = !msg.isPinned;
        if (msg.isPinned) {
            msg.pinnedBy = { id: req.user.id, name: req.user.name };
            msg.pinnedAt = new Date();
        } else {
            msg.pinnedBy = undefined;
            msg.pinnedAt = undefined;
        }
        await msg.save();

        const payload = {
            id: msg.id,
            chatId: msg.chatId,
            isPinned: msg.isPinned,
            pinnedBy: msg.pinnedBy || null,
            pinnedAt: msg.pinnedAt || null
        };
        const emitToChat = req.app.get('emitToChatParticipants');
        if (typeof emitToChat === 'function') {
            await emitToChat(msg.chatId, 'message_pinned', payload, null);
        }

        return res.status(200).json(payload);
    } catch (error) {
        console.error('Pin message error:', error);
        return res.status(500).json({ message: 'Failed to update pin status.' });
    }
});

// 9. Save / Unsave (Bookmark) message privately per user
router.post('/:messageId/save', async (req, res) => {
    try {
        const { messageId } = req.params;
        const msg = await Message.findOne({ id: messageId });
        if (!msg) return res.status(404).json({ message: 'Message not found.' });
        if (!(await canAccessChat(req.user.id, msg.chatId))) {
            return res.status(403).json({ message: 'Access denied.' });
        }

        const alreadySaved = (msg.savedBy || []).includes(req.user.id);
        if (alreadySaved) {
            msg.savedBy = msg.savedBy.filter((id) => id !== req.user.id);
        } else {
            msg.savedBy.push(req.user.id);
        }
        await msg.save();

        const payload = {
            id: msg.id,
            chatId: msg.chatId,
            saved: !alreadySaved,
            savedBy: msg.savedBy
        };

        const io = req.app.get('io');
        if (io) {
            io.to(`user:${req.user.id}`).emit('message_saved', payload);
        }

        return res.status(200).json(payload);
    } catch (error) {
        console.error('Save message error:', error);
        return res.status(500).json({ message: 'Failed to save message.' });
    }
});

module.exports = router;
