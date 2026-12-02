function normalizeModelName(raw) {
    return String(raw || '')
        .trim()
        .replace(/^['"]+|['"]+$/g, '')
        .replace(/^models\//i, '')
        .trim();
}

function parseCsvModels(raw, excludePrimary = '') {
    const cleanPrimary = normalizeModelName(excludePrimary);
    return [...new Set(
        String(raw || '')
            .split(',')
            .map((entry) => normalizeModelName(entry))
            .filter((entry) => entry && entry !== cleanPrimary)
    )];
}

function parsePositiveInt(raw, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    const floored = Math.floor(n);
    if (floored < min) return fallback;
    return Math.min(floored, max);
}

function parseNonNegInt(raw, fallback, max = Number.MAX_SAFE_INTEGER) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    const floored = Math.floor(n);
    if (floored < 0) return fallback;
    return Math.min(floored, max);
}

function getAiModelsConfig() {
    const chatModel = normalizeModelName(process.env.CONVERSA_CHAT_MODEL || process.env.GEMINI_MODEL);
    const chatFallbacks = parseCsvModels(
        process.env.CONVERSA_CHAT_FALLBACK_MODELS || process.env.GEMINI_FALLBACK_MODELS,
        chatModel
    );

    const imageModel = normalizeModelName(process.env.CONVERSA_IMAGE_MODEL);
    const imageFallbacks = parseCsvModels(process.env.CONVERSA_IMAGE_FALLBACK_MODELS, imageModel);

    const searchModel = normalizeModelName(process.env.CONVERSA_SEARCH_MODEL) || chatModel;
    const searchFallbacks = parseCsvModels(
        process.env.CONVERSA_SEARCH_FALLBACK_MODELS || process.env.CONVERSA_CHAT_FALLBACK_MODELS || process.env.GEMINI_FALLBACK_MODELS,
        searchModel
    );

    return {
        apiKey: String(process.env.GEMINI_API_KEY || '').trim(),
        apiVersion: String(process.env.GEMINI_API_VERSION || 'v1beta').trim() || 'v1beta',
        timeoutMs: parsePositiveInt(process.env.CONVERSA_TIMEOUT_MS || process.env.GEMINI_TIMEOUT_MS, 45000, 5000, 120000),
        thinkingLevel: String(process.env.GEMINI_THINKING_LEVEL || '').trim().toUpperCase(),
        preferInteractionsApi: String(process.env.CONVERSA_USE_INTERACTIONS_API || 'true').trim().toLowerCase() !== 'false',
        chatModel,
        chatFallbacks,
        imageModel,
        imageFallbacks,
        searchModel,
        searchFallbacks
    };
}

function getBillingConfig() {
    const freeStarterCredits = parseNonNegInt(process.env.CONVERSA_FREE_CREDITS, 10, 100000);
    const proMonthlyCredits = parsePositiveInt(process.env.CONVERSA_PRO_MONTHLY_CREDITS, 500, 1, 1000000);
    const proPricePaise = parsePositiveInt(process.env.CONVERSA_PRO_PRICE_PAISE, 49900, 100, 100000000);
    const currency = String(process.env.CONVERSA_CURRENCY || 'INR').trim().toUpperCase() || 'INR';
    const proDurationDays = parsePositiveInt(process.env.CONVERSA_PRO_DURATION_DAYS, 30, 1, 3650);

    return {
        razorpayKeyId: String(process.env.RAZORPAY_KEY_ID || '').trim(),
        razorpayKeySecret: String(process.env.RAZORPAY_KEY_SECRET || '').trim(),
        razorpayWebhookSecret: String(process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
        requirePremiumForAdvancedTools: String(process.env.CONVERSA_REQUIRE_PREMIUM_TOOLS || 'false').trim().toLowerCase() === 'true',
        plans: {
            free: {
                id: 'free',
                name: 'Starter Plan',
                description: 'Configured starter allowance to explore Conversa AI chat, coding, and writing.',
                pricePaise: 0,
                currency,
                monthlyCredits: freeStarterCredits,
                intervalDays: proDurationDays,
                features: [
                    `${freeStarterCredits} starter AI credits (configurable)`,
                    'Multi-turn AI chat, coding & writing assistance',
                    'Document & image understanding while credits last',
                    'Standard request rate limit'
                ]
            },
            pro_monthly: {
                id: 'pro_monthly',
                name: 'Conversa Pro (Monthly)',
                description: 'Full access to Conversa AI: coding, image generation, document analysis & live web research.',
                pricePaise: proPricePaise,
                currency,
                monthlyCredits: proMonthlyCredits,
                intervalDays: proDurationDays,
                razorpayPlanId: String(process.env.RAZORPAY_PRO_PLAN_ID || '').trim(),
                features: [
                    `${proMonthlyCredits} monthly AI credits (configurable)`,
                    'Priority Gemini chat, coding & streaming replies',
                    'Dedicated AI Image Generation & editing follow-ups',
                    'PDF & document analysis + Google Search web citations'
                ]
            }
        }
    };
}

function getCreditCosts() {
    return {
        general_chat: parseNonNegInt(process.env.CONVERSA_COST_CHAT, 1, 100),
        coding: parseNonNegInt(process.env.CONVERSA_COST_CODING, 1, 100),
        writing: parseNonNegInt(process.env.CONVERSA_COST_WRITING, 1, 100),
        image_understanding: parseNonNegInt(process.env.CONVERSA_COST_VISION, 2, 100),
        document_analysis: parseNonNegInt(process.env.CONVERSA_COST_DOCUMENT, 2, 100),
        web_research: parseNonNegInt(process.env.CONVERSA_COST_SEARCH, 2, 100),
        image_generation: parseNonNegInt(process.env.CONVERSA_COST_IMAGE, 5, 100)
    };
}

function getUploadConfig() {
    return {
        maxFileBytes: parsePositiveInt(process.env.CONVERSA_MAX_FILE_BYTES, 8 * 1024 * 1024, 262144, 20 * 1024 * 1024),
        maxFilesPerMessage: parsePositiveInt(process.env.CONVERSA_MAX_FILES_PER_MSG, 3, 1, 6),
        allowedImageMimeTypes: new Set([
            'image/png',
            'image/jpeg',
            'image/jpg',
            'image/webp',
            'image/gif'
        ]),
        allowedDocumentMimeTypes: new Set([
            'application/pdf',
            'text/plain',
            'text/markdown',
            'text/csv',
            'application/json',
            'application/javascript',
            'text/javascript',
            'text/html',
            'text/css',
            'text/x-python'
        ]),
        allowedDocumentExtensions: new Set([
            '.pdf', '.txt', '.md', '.csv', '.json', '.js', '.mjs', '.cjs',
            '.ts', '.py', '.html', '.css', '.java', '.c', '.cpp', '.xml', '.yaml', '.yml'
        ])
    };
}

function getRateLimitConfig() {
    return {
        windowMs: parsePositiveInt(process.env.CONVERSA_RATE_WINDOW_MS, 60 * 1000, 5000, 3600000),
        maxRequests: parsePositiveInt(process.env.CONVERSA_RATE_MAX, 20, 1, 500)
    };
}

module.exports = {
    normalizeModelName,
    parseCsvModels,
    getAiModelsConfig,
    getBillingConfig,
    getCreditCosts,
    getUploadConfig,
    getRateLimitConfig
};
