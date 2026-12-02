const mongoose = require('mongoose');

const aiConversationSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, trim: true, maxlength: 120, default: 'New Conversa AI Chat' },
    lastIntent: {
        type: String,
        enum: [
            'general_chat',
            'coding',
            'image_generation',
            'image_understanding',
            'document_analysis',
            'web_research',
            'writing'
        ],
        default: 'general_chat'
    },
    lastInteractionId: { type: String, default: '' },
    lastMessagePreview: { type: String, default: '', maxlength: 240 },
    messageCount: { type: Number, default: 0, min: 0 },
    archived: { type: Boolean, default: false, index: true }
}, {
    timestamps: true,
    collection: 'ai_conversations'
});

aiConversationSchema.index({ userId: 1, archived: 1, updatedAt: -1 });
aiConversationSchema.index({ userId: 1, title: 'text', lastMessagePreview: 'text' });

module.exports = mongoose.model('AiConversation', aiConversationSchema);
