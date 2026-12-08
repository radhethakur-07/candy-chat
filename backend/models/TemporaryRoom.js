const mongoose = require('mongoose');

const tempParticipantSchema = new mongoose.Schema({
    participantId: { type: String, required: true },
    userId: { type: String, default: null },
    displayName: { type: String, required: true, trim: true, maxlength: 40 },
    avatar: { type: String, default: '' },
    role: { type: String, enum: ['creator', 'participant'], required: true },
    isGuest: { type: Boolean, default: true },
    sessionTokenHash: { type: String, required: true },
    online: { type: Boolean, default: false },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now }
}, { _id: false });

const temporaryRoomSchema = new mongoose.Schema({
    roomId: { type: String, required: true, unique: true, index: true },
    shortCode: { type: String, required: true },
    creatorId: { type: String, required: true, index: true },
    creatorName: { type: String, required: true, trim: true, maxlength: 60 },
    inviteTokenHash: { type: String, required: true, unique: true, index: true },
    maxParticipants: { type: Number, default: 2, min: 2, max: 2 },
    participants: { type: [tempParticipantSchema], default: [] },
    status: { type: String, enum: ['active', 'ended', 'expired'], default: 'active', index: true },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    lastActivityAt: { type: Date, default: Date.now },
    allDisconnectedAt: { type: Date, default: null, index: true },
    endedAt: { type: Date, default: null }
}, { timestamps: false });

// MongoDB TTL backup safety net (immediate deletion happens programmatically on end/expire/grace)
temporaryRoomSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('TemporaryRoom', temporaryRoomSchema);
