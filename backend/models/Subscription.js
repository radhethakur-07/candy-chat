const mongoose = require('mongoose');

const usageCountersSchema = new mongoose.Schema({
    requests: { type: Number, default: 0, min: 0 },
    imagesGenerated: { type: Number, default: 0, min: 0 },
    documentsAnalyzed: { type: Number, default: 0, min: 0 },
    webSearches: { type: Number, default: 0, min: 0 },
    tokensUsed: { type: Number, default: 0, min: 0 }
}, { _id: false });

const subscriptionSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    planId: { type: String, enum: ['free', 'pro_monthly'], default: 'free' },
    role: { type: String, enum: ['free', 'premium'], default: 'free', index: true },
    status: {
        type: String,
        enum: ['active', 'cancelled', 'expired', 'past_due'],
        default: 'active',
        index: true
    },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    razorpaySubscriptionId: { type: String, default: '', index: true },
    razorpayCustomerId: { type: String, default: '' },
    currentPeriodStart: { type: Date, default: Date.now },
    currentPeriodEnd: { type: Date, default: null, index: true },
    cancelledAt: { type: Date, default: null },
    creditsTotal: { type: Number, default: 0, min: 0 },
    creditsRemaining: { type: Number, default: 0, min: 0 },
    creditsUsed: { type: Number, default: 0, min: 0 },
    usageCounters: { type: usageCountersSchema, default: () => ({}) }
}, {
    timestamps: true,
    collection: 'subscriptions'
});

subscriptionSchema.index({ role: 1, status: 1, currentPeriodEnd: 1 });

module.exports = mongoose.model('Subscription', subscriptionSchema);
