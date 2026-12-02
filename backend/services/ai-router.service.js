const AiMessage = require('../models/AiMessage');
const { generateChatResponse } = require('./gemini-chat.service');
const { generateImage } = require('./image-generation.service');
const { analyzeImages } = require('./image-understanding.service');
const { analyzeDocuments } = require('./document-ai.service');
const { performWebResearch } = require('./web-search.service');

const CAPABILITY_LABELS = {
    general_chat: 'General AI',
    coding: 'Coding Assistant',
    image_generation: 'Image Generation',
    image_understanding: 'Vision Analysis',
    document_analysis: 'Document Assistant',
    web_research: 'Web Research',
    writing: 'Writing Assistant'
};

/**
 * Classifies prompt + attachments + conversation context into the appropriate AI capability
 * so users never have to switch modes or select models manually.
 */
function detectIntent({ prompt = '', attachments = [], conversationLastIntent = '', hasRecentGeneratedImage = false } = {}) {
    const cleanPrompt = String(prompt || '').trim();
    const lower = cleanPrompt.toLowerCase();

    const docAttachments = (attachments || []).filter((a) => a.kind === 'document');
    const imageAttachments = (attachments || []).filter((a) => a.kind === 'image');

    const wantsImageEditOrGen =
        /\b(generate|create|draw|paint|sketch|render|design|illustrate|make|produce)\b.*\b(image|picture|photo|illustration|art|artwork|poster|logo|avatar|banner|wallpaper|scene|icon)\b/i.test(lower) ||
        /\b(text-to-image|image of|picture of|illustration of|logo for)\b/i.test(lower);

    // Explicit uploaded document takes priority for summarization / Q&A
    if (docAttachments.length > 0) {
        return 'document_analysis';
    }

    // Uploaded image -> analyze unless user explicitly asks to generate a transformed image
    if (imageAttachments.length > 0) {
        if (/\b(edit|remix|transform|restyle|turn this into|generate a variation|regenerate)\b/i.test(lower)) {
            return 'image_generation';
        }
        return 'image_understanding';
    }

    if (wantsImageEditOrGen) {
        return 'image_generation';
    }

    // Follow-up modification in an image generation thread
    if (
        conversationLastIntent === 'image_generation' &&
        hasRecentGeneratedImage &&
        /\b(change|modify|edit|make it|add|remove|brighter|darker|sunset|night|color|background|style|regenerate|another|aspect|crop)\b/i.test(lower)
    ) {
        return 'image_generation';
    }

    // Live / recent web research requests
    if (
        /\b(latest|recent|today|yesterday|this week|this year|current news|breaking news|stock price|weather|score|who won|what happened|search web|search the web|look up|cite sources|with sources|current price|release date|2026|2027)\b/i.test(lower)
    ) {
        return 'web_research';
    }

    // Follow-up document question when conversation already has an attached document
    if (
        conversationLastIntent === 'document_analysis' &&
        /\b(pdf|document|file|doc|page|section|chapter|summary|summarize|resume|report|notes|from the file|in it|extract|list|key points|bullet|timeline|date|clause|explain|there|this|above)\b/i.test(lower)
    ) {
        return 'document_analysis';
    }

    // Follow-up vision question when conversation already has an uploaded image
    if (
        conversationLastIntent === 'image_understanding' &&
        /\b(image|photo|screenshot|picture|diagram|visible text|top left|background|in this|describe|explain|read|extract|text)\b/i.test(lower)
    ) {
        return 'image_understanding';
    }

    // Coding & debugging
    if (
        /```/.test(cleanPrompt) ||
        /\b(code|coding|program|script|function|debug|fix bug|stack trace|error in|syntax|refactor|optimize code|algorithm|regex|html|css|javascript|typescript|python|java\b|c\+\+|react|node\.js|express|mongodb|sql|api endpoint|portfolio website|landing page|dockerfile|unit test|git)\b/i.test(lower)
    ) {
        return 'coding';
    }

    // Writing & proofreading
    if (
        /\b(write an email|draft an email|professional email|cover letter|resume|cv|proofread|rewrite|paraphrase|grammar|caption|linkedin post|tweet|instagram|blog post|article|essay|formal letter|apology letter|proposal|notice|speech|invitation)\b/i.test(lower)
    ) {
        return 'writing';
    }

    return 'general_chat';
}

async function resolveContextualFiles({ userId, conversationId, attachments = [] }) {
    const docIds = attachments.filter((a) => a.kind === 'document').map((a) => a.fileId);
    const imgIds = attachments.filter((a) => a.kind === 'image').map((a) => a.fileId);

    let lastGeneratedImageIds = [];
    if (conversationId) {
        const recentAssistantImgMsg = await AiMessage.findOne({
            userId,
            conversationId,
            'generatedImages.0': { $exists: true }
        })
            .sort({ createdAt: -1 })
            .select('generatedImages')
            .lean();

        if (recentAssistantImgMsg?.generatedImages?.length > 0) {
            lastGeneratedImageIds = recentAssistantImgMsg.generatedImages.map((g) => g.fileId);
        }

        // Reuse most recent uploaded file of that kind for seamless follow-up Q&A
        if (docIds.length === 0) {
            const recentDocMsg = await AiMessage.findOne({
                userId,
                conversationId,
                'attachments.kind': 'document'
            })
                .sort({ createdAt: -1 })
                .select('attachments')
                .lean();
            if (recentDocMsg?.attachments) {
                docIds.push(
                    ...recentDocMsg.attachments.filter((a) => a.kind === 'document').map((a) => a.fileId)
                );
            }
        }

        if (imgIds.length === 0) {
            const recentImgMsg = await AiMessage.findOne({
                userId,
                conversationId,
                'attachments.kind': 'image'
            })
                .sort({ createdAt: -1 })
                .select('attachments')
                .lean();
            if (recentImgMsg?.attachments) {
                imgIds.push(
                    ...recentImgMsg.attachments.filter((a) => a.kind === 'image').map((a) => a.fileId)
                );
            }
        }
    }

    return { docIds, imgIds, lastGeneratedImageIds };
}

/**
 * Central AI orchestrator: routes request intent to the right capability service
 * and normalizes the response payload for persistence and UI rendering.
 */
async function routeAndExecute({
    userId,
    conversationId,
    prompt,
    intent,
    attachments = [],
    history = [],
    previousInteractionId = '',
    aspectRatio = '',
    signal = null,
    onChunk = null
}) {
    const contextFiles = await resolveContextualFiles({ userId, conversationId, attachments });
    let result;

    if (intent === 'image_generation') {
        const currentImgIds = attachments.filter((a) => a.kind === 'image').map((a) => a.fileId);
        const refIds = currentImgIds.length > 0 ? currentImgIds : contextFiles.lastGeneratedImageIds;
        result = await generateImage({
            userId,
            conversationId,
            prompt,
            aspectRatio,
            referenceImageFileIds: refIds,
            signal
        });
    } else if (intent === 'image_understanding') {
        result = await analyzeImages({
            userId,
            prompt,
            imageFileIds: contextFiles.imgIds,
            history,
            signal,
            onChunk
        });
    } else if (intent === 'document_analysis') {
        result = await analyzeDocuments({
            userId,
            prompt,
            documentFileIds: contextFiles.docIds,
            history,
            signal,
            onChunk
        });
    } else if (intent === 'web_research') {
        result = await performWebResearch({
            prompt,
            history,
            signal,
            onChunk
        });
    } else {
        result = await generateChatResponse({
            prompt,
            intent,
            history,
            previousInteractionId,
            signal,
            onChunk
        });
    }

    return {
        intent,
        capabilityLabel: CAPABILITY_LABELS[intent] || 'General AI',
        text: result.text || '',
        modelUsed: result.modelUsed || '',
        interactionId: result.interactionId || '',
        generatedImages: result.generatedImages || [],
        citations: result.citations || [],
        searchQueries: result.searchQueries || [],
        grounded: Boolean(result.grounded),
        usage: result.usage || { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    };
}

module.exports = {
    CAPABILITY_LABELS,
    detectIntent,
    resolveContextualFiles,
    routeAndExecute
};
