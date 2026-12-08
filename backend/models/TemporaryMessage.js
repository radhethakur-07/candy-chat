const mongoose = require('mongoose');

const temporaryMessageSchema = new mongoose.Schema({
    id: { type: String, required: true, index: true },
    roomId: { type: String, required: true, index: true },
    senderId: { type: String, required: true },
    senderName: { type: String, required: true, trim: true, maxlength: 60 },
    avatar: { type: String, default: '' },
    content: { type: String, required: true, maxlength: 5000 },
    timestamp: { type: Date, default: Date.now },
    time: { type: String, default: '' },
    expireAt: { type: Date, required: true }
}, { timestamps: false });

// TTL safety net tied directly to parent temporary room expiry
temporaryMessageSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('TemporaryMessage', temporaryMessageSchema);
