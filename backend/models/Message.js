const mongoose = require('mongoose');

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
    fileName: { type: String }
}, { timestamps: true });

module.exports = mongoose.model('Message', messageSchema);
