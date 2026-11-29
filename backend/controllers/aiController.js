const Message = require('../models/Message');
const geminiService = require('../services/gemini.service');

function handleControllerError(res, error) {
    if (error instanceof geminiService.AiServiceError) {
        return res.status(error.statusCode).json({
            code: error.code,
            message: error.message
        });
    }
    console.error('❌ AI Controller Error:', error);
    return res.status(500).json({
        code: 'AI_INTERNAL_ERROR',
        message: 'Unexpected error while processing AI request.'
    });
}

exports.getAiStatus = (req, res) => {
    const model = typeof geminiService.getEffectiveModelName === 'function'
        ? geminiService.getEffectiveModelName()
        : geminiService.getModelName();
    return res.status(200).json({
        configured: geminiService.isConfigured(),
        model,
        configuredModel: geminiService.getModelName(),
        modelSource: process.env.GEMINI_MODEL && process.env.GEMINI_MODEL.trim() ? 'env' : 'default',
        supportedLanguages: geminiService.SUPPORTED_LANGUAGES
    });
};

exports.translateMessage = async (req, res) => {
    try {
        const { chatId, messageId, text, targetLanguage } = req.body || {};

        let sourceText = typeof text === 'string' ? text.trim() : '';

        // Always verify stored message against chatId when messageId is provided
        if (messageId && typeof messageId === 'string') {
            const stored = await Message.findOne({ id: messageId, chatId }).select('text chatId');
            if (stored) {
                sourceText = (stored.text || '').trim();
            } else if (!sourceText) {
                return res.status(404).json({ message: 'Message not found in this conversation.' });
            }
        }

        if (!sourceText) {
            return res.status(400).json({ message: 'No text message content to translate.' });
        }

        const translation = await geminiService.translateMessage({
            text: sourceText,
            targetLanguage
        });

        return res.status(200).json({
            messageId: messageId || null,
            chatId,
            ...translation
        });
    } catch (error) {
        return handleControllerError(res, error);
    }
};

exports.summarizeConversation = async (req, res) => {
    try {
        const { chatId, limit } = req.body || {};
        const parsedLimit = Math.min(Math.max(Number(limit) || 120, 10), 200);

        const totalMessages = await Message.countDocuments({ chatId });
        if (totalMessages === 0) {
            return res.status(400).json({
                code: 'EMPTY_CONVERSATION',
                message: 'There are no messages in this conversation to summarize yet.'
            });
        }

        const recentDocs = await Message.find({ chatId })
            .sort({ createdAt: -1 })
            .limit(parsedLimit)
            .select('text senderName senderEmail time attachment attachmentType fileName createdAt')
            .lean();

        const chronological = recentDocs.reverse();
        const summary = await geminiService.summarizeConversation({
            messages: chronological,
            totalMessages,
            isPartial: totalMessages > chronological.length
        });

        return res.status(200).json({
            chatId,
            ...summary
        });
    } catch (error) {
        return handleControllerError(res, error);
    }
};

exports.generateSmartReply = async (req, res) => {
    try {
        const { chatId } = req.body || {};

        const recentDocs = await Message.find({ chatId })
            .sort({ createdAt: -1 })
            .limit(20)
            .select('text senderId senderEmail senderName time attachment attachmentType fileName createdAt')
            .lean();

        const chronological = recentDocs.reverse();
        const result = await geminiService.generateSmartReplies({
            messages: chronological,
            currentUserId: req.user.id,
            currentUserEmail: req.user.email,
            currentUserName: req.user.name
        });

        return res.status(200).json({
            chatId,
            ...result
        });
    } catch (error) {
        return handleControllerError(res, error);
    }
};
