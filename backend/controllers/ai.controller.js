const crypto = require('node:crypto');
const path = require('node:path');
const AiConversation = require('../models/AiConversation');
const AiMessage = require('../models/AiMessage');
const AiFile = require('../models/AiFile');
const aiRouter = require('../services/ai-router.service');
const aiUsageService = require('../services/ai-usage.service');
const { ConversaAiError } = require('../services/conversa-client.service');
const { assertCapabilityEntitlement } = require('../middleware/premium.middleware');
const { getAiModelsConfig, getUploadConfig, getCreditCosts } = require('../config/aiConfig');

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

function isValidObjectId(id) {
    return typeof id === 'string' && OBJECT_ID_PATTERN.test(id.trim());
}

function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAutoTitle(prompt, attachments = []) {
    const clean = String(prompt || '').trim().replace(/\s+/g, ' ');
    if (clean) {
        return clean.length > 56 ? `${clean.slice(0, 53)}...` : clean;
    }
    if (attachments.length > 0) {
        return `Analysis: ${attachments[0].name}`.slice(0, 60);
    }
    return 'New Conversa AI Chat';
}

function validateFileMagicBytes(buffer, mimeType) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
    if (mimeType === 'application/pdf') {
        return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    }
    if (mimeType === 'image/png') {
        return buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    }
    if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
        return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }
    if (mimeType === 'image/gif') {
        const hdr = buffer.subarray(0, 6).toString('ascii');
        return hdr === 'GIF87a' || hdr === 'GIF89a';
    }
    if (mimeType === 'image/webp') {
        return buffer.length >= 12 &&
            buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
            buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    // Plain-text/code uploads must not start with binary executable headers (MZ / ELF / PDF)
    const head4 = buffer.subarray(0, 4).toString('hex');
    if (head4.startsWith('4d5a') || head4 === '7f454c46') return false;
    return true;
}

function decodeBase64Upload(rawDataUrl, fallbackMime = '') {
    let mimeType = String(fallbackMime || '').trim().toLowerCase();
    let base64Body = String(rawDataUrl || '').trim();
    const match = base64Body.match(/^data:([^;]+);base64,(.+)$/i);
    if (match) {
        mimeType = match[1].toLowerCase().trim();
        base64Body = match[2].trim();
    }
    if (!base64Body) return { buffer: Buffer.alloc(0), mimeType };
    const buffer = Buffer.from(base64Body, 'base64');
    return { buffer, mimeType };
}

function writeSseEvent(res, eventName, payload) {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function sendErrorResponse(res, error, isSse = false) {
    const statusCode = error?.statusCode || (error instanceof ConversaAiError ? error.statusCode : 500);
    const code = error?.code || 'CONVERSA_ERROR';
    const message = error?.message || 'Unable to process Conversa AI request.';

    const payload = {
        code,
        message,
        ...(error?.creditsRemaining !== undefined ? { creditsRemaining: error.creditsRemaining } : {}),
        ...(error?.creditsRequired !== undefined ? { creditsRequired: error.creditsRequired } : {})
    };

    if (isSse) {
        if (!res.headersSent) {
            return res.status(statusCode).json(payload);
        }
        writeSseEvent(res, 'error', payload);
        return res.end();
    }

    return res.status(statusCode).json(payload);
}

exports.getStatus = async (req, res) => {
    try {
        const modelsCfg = getAiModelsConfig();
        const subscription = await aiUsageService.getUsageSummary(req.user.id);
        const uploadCfg = getUploadConfig();

        return res.status(200).json({
            configured: Boolean(modelsCfg.apiKey && modelsCfg.chatModel),
            capabilities: {
                chat: Boolean(modelsCfg.apiKey && modelsCfg.chatModel),
                coding: Boolean(modelsCfg.apiKey && modelsCfg.chatModel),
                writing: Boolean(modelsCfg.apiKey && modelsCfg.chatModel),
                vision: Boolean(modelsCfg.apiKey && modelsCfg.chatModel),
                document: Boolean(modelsCfg.apiKey && modelsCfg.chatModel),
                webResearch: Boolean(modelsCfg.apiKey && modelsCfg.searchModel),
                imageGeneration: Boolean(modelsCfg.apiKey && modelsCfg.imageModel)
            },
            models: {
                chatConfigured: Boolean(modelsCfg.chatModel),
                imageConfigured: Boolean(modelsCfg.imageModel),
                searchConfigured: Boolean(modelsCfg.searchModel)
            },
            limits: {
                maxFileBytes: uploadCfg.maxFileBytes,
                maxFilesPerMessage: uploadCfg.maxFilesPerMessage
            },
            creditCosts: getCreditCosts(),
            subscription
        });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.listConversations = async (req, res) => {
    try {
        const q = String(req.query?.q || '').trim();
        const query = { userId: req.user.id, archived: false };
        if (q) {
            const safeRegex = new RegExp(escapeRegex(q), 'i');
            query.$or = [{ title: safeRegex }, { lastMessagePreview: safeRegex }];
        }

        const conversations = await AiConversation.find(query)
            .sort({ updatedAt: -1 })
            .limit(60)
            .lean();

        return res.status(200).json({ conversations });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.createConversation = async (req, res) => {
    try {
        const rawTitle = String(req.body?.title || '').trim();
        const title = rawTitle ? rawTitle.slice(0, 120) : 'New Conversa AI Chat';
        const conversation = await AiConversation.create({
            userId: req.user.id,
            title
        });
        return res.status(201).json({ conversation });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.getConversation = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!isValidObjectId(conversationId)) {
            return res.status(400).json({ message: 'Invalid conversation ID.' });
        }

        const conversation = await AiConversation.findOne({ _id: conversationId, userId: req.user.id }).lean();
        if (!conversation) {
            return res.status(404).json({ message: 'Conversa AI conversation not found.' });
        }

        const messages = await AiMessage.find({ conversationId, userId: req.user.id })
            .sort({ createdAt: 1 })
            .lean();

        return res.status(200).json({ conversation, messages });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.renameConversation = async (req, res) => {
    try {
        const { conversationId } = req.params;
        const title = String(req.body?.title || '').trim();
        if (!isValidObjectId(conversationId)) {
            return res.status(400).json({ message: 'Invalid conversation ID.' });
        }
        if (!title || title.length > 120) {
            return res.status(400).json({ message: 'Conversation title must be 1 to 120 characters.' });
        }

        const conversation = await AiConversation.findOneAndUpdate(
            { _id: conversationId, userId: req.user.id },
            { $set: { title } },
            { new: true }
        ).lean();

        if (!conversation) {
            return res.status(404).json({ message: 'Conversation not found.' });
        }
        return res.status(200).json({ conversation });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.deleteConversation = async (req, res) => {
    try {
        const { conversationId } = req.params;
        if (!isValidObjectId(conversationId)) {
            return res.status(400).json({ message: 'Invalid conversation ID.' });
        }

        const deleted = await AiConversation.findOneAndDelete({ _id: conversationId, userId: req.user.id });
        if (!deleted) {
            return res.status(404).json({ message: 'Conversation not found.' });
        }

        await Promise.all([
            AiMessage.deleteMany({ conversationId, userId: req.user.id }),
            AiFile.deleteMany({ conversationId, userId: req.user.id })
        ]);

        return res.status(200).json({ deleted: true, conversationId });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.uploadFile = async (req, res) => {
    try {
        const uploadCfg = getUploadConfig();
        const fileName = String(req.body?.fileName || 'upload').trim().slice(0, 180) || 'upload';
        const conversationId = req.body?.conversationId && isValidObjectId(req.body.conversationId)
            ? req.body.conversationId
            : null;

        if (conversationId) {
            const convExists = await AiConversation.exists({ _id: conversationId, userId: req.user.id });
            if (!convExists) {
                return res.status(404).json({ message: 'Conversation not found.' });
            }
        }

        const { buffer, mimeType: decodedMime } = decodeBase64Upload(req.body?.dataUrl, req.body?.mimeType);
        const mimeType = decodedMime || 'application/octet-stream';

        if (!buffer || buffer.length === 0) {
            return res.status(400).json({ message: 'Uploaded file is empty.' });
        }
        if (buffer.length > uploadCfg.maxFileBytes) {
            const maxMb = (uploadCfg.maxFileBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
            return res.status(413).json({
                message: `File exceeds the maximum allowed size (${maxMb} MB).`
            });
        }

        const ext = path.extname(fileName).toLowerCase();
        const isImage = uploadCfg.allowedImageMimeTypes.has(mimeType);
        const isDocument = uploadCfg.allowedDocumentMimeTypes.has(mimeType) || uploadCfg.allowedDocumentExtensions.has(ext);

        if (!isImage && !isDocument) {
            return res.status(400).json({
                message: 'Unsupported file type. Upload PNG/JPG/WebP/GIF images, PDFs, or plain text/code documents.'
            });
        }

        const effectiveMime = isDocument && !uploadCfg.allowedDocumentMimeTypes.has(mimeType)
            ? 'text/plain'
            : mimeType;

        if (!validateFileMagicBytes(buffer, effectiveMime)) {
            return res.status(400).json({
                message: 'File contents do not match the declared file format.'
            });
        }

        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
        const extractedPreview = effectiveMime.startsWith('text/')
            ? buffer.toString('utf8').slice(0, 260)
            : '';

        const fileDoc = await AiFile.create({
            userId: req.user.id,
            conversationId,
            kind: isImage ? 'upload_image' : 'upload_document',
            originalName: fileName,
            mimeType: effectiveMime,
            sizeBytes: buffer.length,
            sha256,
            data: buffer,
            extractedPreview
        });

        return res.status(201).json({
            file: {
                fileId: fileDoc._id,
                name: fileDoc.originalName,
                mimeType: fileDoc.mimeType,
                sizeBytes: fileDoc.sizeBytes,
                kind: isImage ? 'image' : 'document'
            }
        });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

exports.serveFile = async (req, res) => {
    try {
        const { fileId } = req.params;
        if (!isValidObjectId(fileId)) {
            return res.status(400).json({ message: 'Invalid file ID.' });
        }

        const fileDoc = await AiFile.findOne({ _id: fileId, userId: req.user.id }).select('+data');
        if (!fileDoc || !fileDoc.data) {
            return res.status(404).json({ message: 'File not found.' });
        }

        const safeName = String(fileDoc.originalName || 'file').replace(/["\r\n\\]/g, '_');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('Content-Type', fileDoc.mimeType || 'application/octet-stream');
        const forceDownload = req.query?.download === '1' || req.query?.download === 'true';
        res.setHeader('Content-Disposition', `${forceDownload ? 'attachment' : 'inline'}; filename="${safeName}"`);
        return res.status(200).send(fileDoc.data);
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};

async function resolveConversationAndAttachments({ userId, conversationId, prompt, attachmentIds }) {
    const uploadCfg = getUploadConfig();
    if (!Array.isArray(attachmentIds)) attachmentIds = [];
    if (attachmentIds.length > uploadCfg.maxFilesPerMessage) {
        const err = new Error(`Attach at most ${uploadCfg.maxFilesPerMessage} files per message.`);
        err.statusCode = 400;
        throw err;
    }

    let conversation = null;
    if (conversationId) {
        if (!isValidObjectId(conversationId)) {
            const err = new Error('Invalid conversation ID.');
            err.statusCode = 400;
            throw err;
        }
        conversation = await AiConversation.findOne({ _id: conversationId, userId });
        if (!conversation) {
            const err = new Error('Conversation not found.');
            err.statusCode = 404;
            throw err;
        }
    }

    const validIds = attachmentIds.filter((id) => isValidObjectId(String(id)));
    const ownedFiles = validIds.length > 0
        ? await AiFile.find({ _id: { $in: validIds }, userId }).lean()
        : [];

    if (ownedFiles.length !== validIds.length) {
        const err = new Error('One or more attached files were not found or belong to another user.');
        err.statusCode = 403;
        throw err;
    }

    const attachments = ownedFiles.map((f) => ({
        fileId: f._id,
        name: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        kind: f.kind === 'upload_image' || f.mimeType?.startsWith('image/') ? 'image' : 'document'
    }));

    if (!conversation) {
        conversation = await AiConversation.create({
            userId,
            title: buildAutoTitle(prompt, attachments)
        });
    }

    if (validIds.length > 0) {
        await AiFile.updateMany(
            { _id: { $in: validIds }, userId, conversationId: null },
            { $set: { conversationId: conversation._id } }
        );
    }

    return { conversation, attachments };
}

exports.sendMessage = async (req, res) => {
    const wantsStream = Boolean(req.body?.stream) || String(req.headers.accept || '').includes('text/event-stream');
    let reservation = null;
    let userMessage = null;
    let sseOpen = false;
    let completed = false;
    const abortController = new AbortController();

    try {
        const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
        const aspectRatio = typeof req.body?.aspectRatio === 'string' ? req.body.aspectRatio.trim() : '';
        const attachmentIds = Array.isArray(req.body?.attachmentIds) ? req.body.attachmentIds : [];

        if (!prompt && attachmentIds.length === 0) {
            return res.status(400).json({ message: 'Please enter a prompt or attach an image/document.' });
        }
        if (prompt.length > 25000) {
            return res.status(400).json({ message: 'Prompt exceeds 25,000 characters.' });
        }

        const { conversation, attachments } = await resolveConversationAndAttachments({
            userId: req.user.id,
            conversationId: req.body?.conversationId,
            prompt,
            attachmentIds
        });

        const historyDocs = await AiMessage.find({ conversationId: conversation._id, userId: req.user.id })
            .sort({ createdAt: -1 })
            .limit(16)
            .select('role text attachments generatedImages intent interactionId')
            .lean();
        const history = historyDocs.reverse();
        const hasRecentGeneratedImage = history.some((m) => Array.isArray(m.generatedImages) && m.generatedImages.length > 0);

        const intent = aiRouter.detectIntent({
            prompt,
            attachments,
            conversationLastIntent: conversation.lastIntent,
            hasRecentGeneratedImage
        });

        assertCapabilityEntitlement(req.subscription, intent);

        reservation = await aiUsageService.reserveCredits({
            userId: req.user.id,
            capability: intent,
            conversationId: conversation._id
        });

        userMessage = await AiMessage.create({
            conversationId: conversation._id,
            userId: req.user.id,
            role: 'user',
            intent,
            text: prompt,
            attachments
        });

        if (wantsStream) {
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
            sseOpen = true;

            res.on('close', () => {
                if (!completed && !res.writableFinished) {
                    abortController.abort();
                }
            });

            writeSseEvent(res, 'meta', {
                conversationId: conversation._id,
                userMessage,
                intent,
                capabilityLabel: aiRouter.CAPABILITY_LABELS[intent] || 'General AI',
                creditsRemaining: reservation.creditsRemaining
            });
        }

        const effectivePrompt = prompt || (
            attachments[0]?.kind === 'image'
                ? 'Analyze this image and explain any visible content or text.'
                : 'Summarize this document, extract key insights, and list key takeaways.'
        );

        const result = await aiRouter.routeAndExecute({
            userId: req.user.id,
            conversationId: conversation._id,
            prompt: effectivePrompt,
            intent,
            attachments,
            history,
            previousInteractionId: conversation.lastInteractionId || '',
            aspectRatio,
            signal: abortController.signal,
            onChunk: wantsStream ? (delta) => writeSseEvent(res, 'delta', { text: delta }) : null
        });

        const assistantMessage = await AiMessage.create({
            conversationId: conversation._id,
            userId: req.user.id,
            role: 'assistant',
            intent: result.intent,
            modelUsed: result.modelUsed,
            interactionId: result.interactionId,
            text: result.text,
            generatedImages: result.generatedImages,
            citations: result.citations,
            searchQueries: result.searchQueries,
            grounded: result.grounded,
            usage: {
                ...result.usage,
                creditsCharged: reservation.creditsCharged
            },
            status: 'completed'
        });

        const previewSource = result.text || (result.generatedImages.length > 0 ? 'Generated image' : '');
        const shouldAutoTitle = conversation.messageCount === 0 && conversation.title === 'New Conversa AI Chat';

        const updatedConversation = await AiConversation.findOneAndUpdate(
            { _id: conversation._id, userId: req.user.id },
            {
                $set: {
                    lastIntent: result.intent,
                    lastMessagePreview: previewSource.replace(/\s+/g, ' ').slice(0, 180),
                    ...(result.interactionId ? { lastInteractionId: result.interactionId } : {}),
                    ...(shouldAutoTitle ? { title: buildAutoTitle(prompt, attachments) } : {})
                },
                $inc: { messageCount: 2 }
            },
            { new: true }
        ).lean();

        await aiUsageService.settleReservation({
            reservationId: reservation.reservationId,
            userId: req.user.id,
            messageId: assistantMessage._id,
            modelUsed: result.modelUsed,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            totalTokens: result.usage.totalTokens,
            capability: result.intent
        });

        const subscriptionSummary = await aiUsageService.getUsageSummary(req.user.id);
        completed = true;

        const payload = {
            conversation: updatedConversation,
            userMessage,
            assistantMessage,
            subscription: subscriptionSummary
        };

        if (wantsStream) {
            writeSseEvent(res, 'done', payload);
            return res.end();
        }
        return res.status(200).json(payload);
    } catch (error) {
        if (!completed && userMessage?._id) {
            await AiMessage.deleteOne({ _id: userMessage._id, userId: req.user.id })
                .catch((cleanupErr) => console.error('❌ Failed user message cleanup error:', cleanupErr));
        }
        if (reservation?.reservationId) {
            await aiUsageService.refundReservation({
                reservationId: reservation.reservationId,
                userId: req.user.id
            }).catch((refundErr) => console.error('❌ Credit refund error:', refundErr));
        }
        if (error?.code === 'REQUEST_ABORTED' && sseOpen && res.writableEnded) {
            return undefined;
        }
        return sendErrorResponse(res, error, wantsStream && sseOpen);
    }
};

exports.regenerateMessage = async (req, res) => {
    let reservation = null;
    try {
        const { conversationId, messageId } = req.params;
        if (!isValidObjectId(conversationId) || !isValidObjectId(messageId)) {
            return res.status(400).json({ message: 'Invalid conversation or message ID.' });
        }

        const conversation = await AiConversation.findOne({ _id: conversationId, userId: req.user.id });
        if (!conversation) {
            return res.status(404).json({ message: 'Conversation not found.' });
        }

        const targetMsg = await AiMessage.findOne({ _id: messageId, conversationId, userId: req.user.id });
        if (!targetMsg) {
            return res.status(404).json({ message: 'Message not found.' });
        }

        let sourceUserMsg = targetMsg;
        if (targetMsg.role === 'assistant') {
            sourceUserMsg = await AiMessage.findOne({
                conversationId,
                userId: req.user.id,
                role: 'user',
                createdAt: { $lte: targetMsg.createdAt }
            }).sort({ createdAt: -1 });
        }

        if (!sourceUserMsg) {
            return res.status(400).json({ message: 'No user prompt found to regenerate from.' });
        }

        const historyDocs = await AiMessage.find({
            conversationId,
            userId: req.user.id,
            createdAt: { $lt: sourceUserMsg.createdAt }
        })
            .sort({ createdAt: -1 })
            .limit(16)
            .select('role text attachments generatedImages intent interactionId')
            .lean();
        const history = historyDocs.reverse();
        const hasRecentGeneratedImage = history.some((m) => Array.isArray(m.generatedImages) && m.generatedImages.length > 0);

        const intent = aiRouter.detectIntent({
            prompt: sourceUserMsg.text || '',
            attachments: sourceUserMsg.attachments || [],
            conversationLastIntent: conversation.lastIntent,
            hasRecentGeneratedImage
        });

        assertCapabilityEntitlement(req.subscription, intent);

        reservation = await aiUsageService.reserveCredits({
            userId: req.user.id,
            capability: intent,
            conversationId: conversation._id
        });

        const result = await aiRouter.routeAndExecute({
            userId: req.user.id,
            conversationId: conversation._id,
            prompt: sourceUserMsg.text || 'Analyze the attached content.',
            intent,
            attachments: sourceUserMsg.attachments || [],
            history
        });

        const assistantMessage = await AiMessage.create({
            conversationId: conversation._id,
            userId: req.user.id,
            role: 'assistant',
            intent: result.intent,
            modelUsed: result.modelUsed,
            interactionId: result.interactionId,
            text: result.text,
            generatedImages: result.generatedImages,
            citations: result.citations,
            searchQueries: result.searchQueries,
            grounded: result.grounded,
            usage: {
                ...result.usage,
                creditsCharged: reservation.creditsCharged
            },
            status: 'completed'
        });

        await aiUsageService.settleReservation({
            reservationId: reservation.reservationId,
            userId: req.user.id,
            messageId: assistantMessage._id,
            modelUsed: result.modelUsed,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            totalTokens: result.usage.totalTokens,
            capability: result.intent
        });

        const updatedConversation = await AiConversation.findOneAndUpdate(
            { _id: conversation._id, userId: req.user.id },
            {
                $set: {
                    lastIntent: result.intent,
                    lastMessagePreview: (result.text || 'Generated image').replace(/\s+/g, ' ').slice(0, 180)
                },
                $inc: { messageCount: 1 }
            },
            { new: true }
        ).lean();

        const subscription = await aiUsageService.getUsageSummary(req.user.id);
        return res.status(200).json({
            conversation: updatedConversation,
            assistantMessage,
            subscription
        });
    } catch (error) {
        if (reservation?.reservationId) {
            await aiUsageService.refundReservation({
                reservationId: reservation.reservationId,
                userId: req.user.id
            }).catch(() => {});
        }
        return sendErrorResponse(res, error);
    }
};

exports.submitFeedback = async (req, res) => {
    try {
        const { messageId } = req.params;
        const feedback = req.body?.feedback === 'up' || req.body?.feedback === 'down' ? req.body.feedback : null;
        if (!isValidObjectId(messageId)) {
            return res.status(400).json({ message: 'Invalid message ID.' });
        }

        const updated = await AiMessage.findOneAndUpdate(
            { _id: messageId, userId: req.user.id, role: 'assistant' },
            { $set: { feedback } },
            { new: true }
        ).lean();

        if (!updated) {
            return res.status(404).json({ message: 'Assistant message not found.' });
        }
        return res.status(200).json({ message: updated });
    } catch (error) {
        return sendErrorResponse(res, error);
    }
};
