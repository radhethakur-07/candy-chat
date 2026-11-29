const mongoose = require('mongoose');

const reactionSchema = new mongoose.Schema({
    emoji: { type: String, required: true },
    userId: { type: String, required: true },
    userName: { type: String, default: '' }
}, { _id: false });

const replyPreviewSchema = new mongoose.Schema({
    id: { type: String },
    senderName: { type: String },
    text: { type: String },
    attachmentType: { type: String },
    fileName: { type: String }
}, { _id: false });

const readReceiptSchema = new mongoose.Schema({
    userId: { type: String, required: true },
    userName: { type: String, default: '' },
    readAt: { type: Date, default: Date.now }
}, { _id: false });

const messageSchema = new mongoose.Schema({
    id: { type: String, index: true },
    chatId: { type: String, required: true, index: true },
    text: { type: String },
    sender: { type: String },
    senderId: { type: String, index: true },
    senderEmail: { type: String },
    senderName: { type: String },
    time: { type: String },
    avatar: { type: String },

    // File attachments (Base64 data URLs)
    attachment: { type: String },
    attachmentType: { type: String },
    fileName: { type: String },

    // Reactions
    reactions: { type: [reactionSchema], default: [] },

    // Reply & Forward
    replyTo: { type: replyPreviewSchema, default: null },
    isForwarded: { type: Boolean, default: false },
    forwardedFrom: {
        senderName: { type: String }
    },

    // Edit tracking
    edited: { type: Boolean, default: false },
    editedAt: { type: Date },

    // Pin & Save
    isPinned: { type: Boolean, default: false, index: true },
    pinnedBy: {
        id: { type: String },
        name: { type: String }
    },
    pinnedAt: { type: Date },
    savedBy: { type: [String], default: [], index: true },

    // Delivery & Read Receipts
    deliveredTo: { type: [String], default: [] },
    readBy: { type: [readReceiptSchema], default: [] }
}, { timestamps: true });

module.exports = mongoose.model('Message', messageSchema);
