const mongoose = require('mongoose');

const attachmentRefSchema = new mongoose.Schema({
    fileId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiFile', required: true },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    kind: { type: String, enum: ['image', 'document'], required: true }
}, { _id: false });

const generatedImageSchema = new mongoose.Schema({
    fileId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiFile', required: true },
    mimeType: { type: String, required: true },
    aspectRatio: { type: String, default: '1:1' },
    prompt: { type: String, default: '' }
}, { _id: false });

const citationSchema = new mongoose.Schema({
    title: { type: String, default: 'Web Source', trim: true, maxlength: 200 },
    url: { type: String, required: true, trim: true, maxlength: 1000 },
    domain: { type: String, default: '', trim: true, maxlength: 120 },
    snippet: { type: String, default: '', maxlength: 500 }
}, { _id: false });

const usageSchema = new mongoose.Schema({
    inputTokens: { type: Number, default: 0, min: 0 },
    outputTokens: { type: Number, default: 0, min: 0 },
    totalTokens: { type: Number, default: 0, min: 0 },
    creditsCharged: { type: Number, default: 0, min: 0 }
}, { _id: false });

const aiMessageSchema = new mongoose.Schema({
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
    intent: {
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
    modelUsed: { type: String, default: '' },
    interactionId: { type: String, default: '' },
    text: { type: String, default: '' },
    attachments: { type: [attachmentRefSchema], default: [] },
    generatedImages: { type: [generatedImageSchema], default: [] },
    citations: { type: [citationSchema], default: [] },
    searchQueries: { type: [String], default: [] },
    grounded: { type: Boolean, default: false },
    usage: { type: usageSchema, default: () => ({}) },
    status: { type: String, enum: ['completed', 'error', 'stopped'], default: 'completed' },
    feedback: { type: String, enum: ['up', 'down', null], default: null },
    errorMessage: { type: String, default: '' }
}, {
    timestamps: true,
    collection: 'ai_messages'
});

aiMessageSchema.index({ conversationId: 1, createdAt: 1 });
aiMessageSchema.index({ userId: 1, conversationId: 1, createdAt: 1 });

module.exports = mongoose.model('AiMessage', aiMessageSchema);
