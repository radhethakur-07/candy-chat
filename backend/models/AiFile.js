const mongoose = require('mongoose');

const aiFileSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation', default: null, index: true },
    kind: {
        type: String,
        enum: ['upload_image', 'upload_document', 'generated_image'],
        required: true,
        index: true
    },
    originalName: { type: String, required: true, trim: true, maxlength: 180 },
    mimeType: { type: String, required: true, trim: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    sha256: { type: String, required: true },
    data: { type: Buffer, required: true, select: false },
    extractedPreview: { type: String, default: '', maxlength: 500 }
}, {
    timestamps: true,
    collection: 'ai_files'
});

aiFileSchema.index({ userId: 1, createdAt: -1 });
aiFileSchema.index({ userId: 1, conversationId: 1 });

module.exports = mongoose.model('AiFile', aiFileSchema);
