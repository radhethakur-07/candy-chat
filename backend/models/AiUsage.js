const mongoose = require('mongoose');

const aiUsageSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', default: null },
    messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiMessage', default: null },
    capability: {
        type: String,
        enum: [
            'general_chat',
            'coding',
            'writing',
            'image_generation',
            'image_understanding',
            'document_analysis',
            'web_research'
        ],
        required: true,
        index: true
    },
    modelUsed: { type: String, default: '' },
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
    totalTokens: { type: Number, default: 0, min: 0 },
    creditsCharged: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ['reserved', 'settled', 'refunded'], default: 'reserved', index: true },
    periodKey: { type: String, required: true, index: true }
}, {
    timestamps: true,
    collection: 'ai_usage'
});

aiUsageSchema.index({ userId: 1, createdAt: -1 });
aiUsageSchema.index({ userId: 1, periodKey: 1, capability: 1 });

module.exports = mongoose.model('AiUsage', aiUsageSchema);
