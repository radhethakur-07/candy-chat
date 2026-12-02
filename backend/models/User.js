const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    password: { type: String, required: true },

    // OTP Verification Fields
    otp: { type: String },
    otpExpires: { type: Date },
    isVerified: { type: Boolean, default: false },

    // Profile & Friends Fields
    name: { type: String, default: 'Agent', trim: true },
    avatar: { type: String, default: '' },
    friends: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    friendRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],

    // Conversa AI Role Cache (source of truth stays in subscriptions collection)
    role: { type: String, enum: ['free', 'premium'], default: 'free' }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
