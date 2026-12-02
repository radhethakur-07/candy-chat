const { GoogleGenAI } = require('@google/genai');
const { getAiModelsConfig, normalizeModelName } = require('../config/aiConfig');

class ConversaAiError extends Error {
    constructor(message, statusCode = 500, code = 'CONVERSA_AI_ERROR') {
        super(message);
        this.name = 'ConversaAiError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function sanitizeDetail(msg) {
    return String(msg || '')
        .replace(/AIza[A-Za-z0-9_-]{10,}/g, '[REDACTED_KEY]')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
}

function isAuthError(status, rawMsg) {
    return (
        status === 401 ||
        status === 403 ||
        rawMsg.includes('api_key') ||
        rawMsg.includes('api key') ||
        rawMsg.includes('unauthenticated') ||
        rawMsg.includes('permission denied') ||
        rawMsg.includes('permission_denied')
    );
}

function isRateLimitError(status, rawMsg) {
    return (
        status === 429 ||
        rawMsg.includes('quota') ||
        rawMsg.includes('rate limit') ||
        rawMsg.includes('resource_exhausted') ||
        rawMsg.includes('resource exhausted')
    );
}

function isTimeoutError(status, rawMsg, name = '') {
    return (
        status === 504 ||
        name === 'AbortError' ||
        rawMsg.includes('deadline_exceeded') ||
        rawMsg.includes('deadline expired') ||
        rawMsg.includes('timed out')
    );
}

function isOverloadError(status, rawMsg) {
    return (
        status === 503 ||
        rawMsg.includes('overloaded') ||
        rawMsg.includes('high demand') ||
        rawMsg.includes('service unavailable') ||
        rawMsg.includes('temporarily unavailable')
    );
}

function isLocationUnsupportedError(status, rawMsg) {
    return (
        rawMsg.includes('user location is not supported') ||
        rawMsg.includes('location is not supported') ||
        rawMsg.includes('failed_precondition')
    );
}

function isModelUnavailableError(status, rawMsg) {
    if (status === 404) return true;
    if (isLocationUnsupportedError(status, rawMsg)) return false;
    return (
        rawMsg.includes('not found') ||
        rawMsg.includes('is not supported for') ||
        rawMsg.includes('does not support') ||
        rawMsg.includes('unknown model') ||
        rawMsg.includes('invalid model') ||
        rawMsg.includes('does not exist') ||
        rawMsg.includes('unsupported model') ||
        rawMsg.includes('no longer available')
    );
}

function mapSdkError(error, modelName = '') {
    if (error instanceof ConversaAiError) return error;
    const status = error?.status || error?.statusCode;
    const rawMsg = String(error?.message || '').toLowerCase();
    const detail = sanitizeDetail(error?.message || error);
    console.error('❌ Conversa AI Error:', status || 'unknown', detail);

    if (isAuthError(status, rawMsg)) {
        return new ConversaAiError(
            'Gemini AI authentication failed. Check server GEMINI_API_KEY configuration.',
            503,
            'AI_AUTH_ERROR'
        );
    }
    if (isLocationUnsupportedError(status, rawMsg)) {
        return new ConversaAiError(
            'Gemini API is unavailable from the server region ("User location is not supported"). Redeploy backend to a supported region (e.g. Render US Oregon), turn off unsupported VPN/proxies, or check Google Cloud billing.',
            503,
            'AI_REGION_UNSUPPORTED'
        );
    }
    if (isRateLimitError(status, rawMsg)) {
        return new ConversaAiError(
            'Gemini AI rate limit or quota reached. Please wait a moment and try again.',
            429,
            'AI_RATE_LIMITED'
        );
    }
    if (isTimeoutError(status, rawMsg, error?.name)) {
        return new ConversaAiError(
            'Conversa AI timed out while waiting for the model. Please try a shorter prompt or retry.',
            504,
            'AI_TIMEOUT'
        );
    }
    if (isOverloadError(status, rawMsg)) {
        return new ConversaAiError(
            'Gemini AI service is currently experiencing high demand. Please retry shortly.',
            503,
            'AI_UNAVAILABLE'
        );
    }
    if (isModelUnavailableError(status, rawMsg)) {
        return new ConversaAiError(
            `Configured model "${modelName}" is currently unavailable or does not support this capability.`,
            502,
            'AI_MODEL_UNAVAILABLE'
        );
    }
    return new ConversaAiError(
        'Conversa AI could not complete this request right now. Please try again.',
        502,
        'AI_UPSTREAM_ERROR'
    );
}

function createSdkClient(apiKey, apiVersion, timeoutMs) {
    const httpOptions = { timeout: timeoutMs };
    const opts = { apiKey, httpOptions };
    if (apiVersion) {
        opts.apiVersion = apiVersion;
        httpOptions.apiVersion = apiVersion;
    }
    return new GoogleGenAI(opts);
}

function buildThinkingConfig(model, configuredLevel = '') {
    const custom = String(configuredLevel || '').trim().toUpperCase();
    if (custom && custom !== 'AUTO') {
        if (custom === 'OFF' || custom === '0') return { thinkingBudget: 0 };
        return { thinkingLevel: custom };
    }
    if (/^gemini-2\.5-flash/i.test(model)) {
        return { thinkingBudget: 0 };
    }
    if (/flash-lite/i.test(model)) {
        return { thinkingLevel: 'MINIMAL' };
    }
    if (/^gemini-(?:3|4)/i.test(model)) {
        return { thinkingLevel: 'LOW' };
    }
    return null;
}

function requireConfiguredModels(primaryModel, fallbacks, envHint) {
    const cfg = getAiModelsConfig();
    if (!cfg.apiKey) {
        throw new ConversaAiError(
            'Gemini AI is not configured on the server. Set GEMINI_API_KEY in backend/.env.',
            503,
            'AI_NOT_CONFIGURED'
        );
    }
    const cleanPrimary = normalizeModelName(primaryModel);
    if (!cleanPrimary) {
        throw new ConversaAiError(
            `Required AI model is not configured on the server. Set ${envHint} in backend/.env.`,
            503,
            'AI_MODEL_NOT_CONFIGURED'
        );
    }
    const models = [cleanPrimary, ...(fallbacks || []).map(normalizeModelName).filter((m) => m && m !== cleanPrimary)];
    return { cfg, models };
}

function getApiVersions(cfg) {
    const versions = [];
    if (cfg.apiVersion) versions.push(cfg.apiVersion);
    if (!versions.includes('v1beta')) versions.push('v1beta');
    if (!versions.includes('v1')) versions.push('v1');
    return versions;
}

/**
 * Executes an async SDK task across configured models and API versions cleanly.
 * Never invents hardcoded fallback models: uses strictly models provided from aiConfig/env.
 */
async function executeWithConfiguredModels({
    primaryModel,
    fallbacks = [],
    envHint = 'GEMINI_MODEL',
    signal = null,
    runner
}) {
    const { cfg, models } = requireConfiguredModels(primaryModel, fallbacks, envHint);
    const versions = getApiVersions(cfg);

    let lastError = null;
    let lastModel = models[0];

    for (const model of models) {
        let modelFailedWithCapacity = false;
        for (const apiVersion of versions) {
            if (signal?.aborted) {
                throw new ConversaAiError('Generation stopped by user.', 499, 'REQUEST_ABORTED');
            }
            if (modelFailedWithCapacity) break;

            lastModel = model;
            try {
                const ai = createSdkClient(cfg.apiKey, apiVersion, cfg.timeoutMs);
                return await runner({ ai, model, apiVersion, cfg });
            } catch (error) {
                if (error instanceof ConversaAiError) {
                    if (error.code === 'AI_AUTH_ERROR' || error.code === 'REQUEST_ABORTED') throw error;
                    lastError = error;
                    continue;
                }
                const status = error?.status || error?.statusCode;
                const rawMsg = String(error?.message || '').toLowerCase();
                if (isAuthError(status, rawMsg) || isLocationUnsupportedError(status, rawMsg)) {
                    throw mapSdkError(error, model);
                }
                lastError = error;
                if (isOverloadError(status, rawMsg) || isTimeoutError(status, rawMsg, error?.name) || isRateLimitError(status, rawMsg)) {
                    modelFailedWithCapacity = true;
                }
            }
        }
    }

    throw mapSdkError(lastError, lastModel);
}

function extractUsage(usageMeta) {
    if (!usageMeta || typeof usageMeta !== 'object') {
        return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    }
    const inputTokens = Number(usageMeta.promptTokenCount ?? usageMeta.total_input_tokens ?? usageMeta.input_tokens ?? 0) || 0;
    const outputTokens = Number(usageMeta.candidatesTokenCount ?? usageMeta.total_output_tokens ?? usageMeta.output_tokens ?? 0) || 0;
    const totalTokens = Number(usageMeta.totalTokenCount ?? usageMeta.total_tokens ?? (inputTokens + outputTokens)) || (inputTokens + outputTokens);
    return { inputTokens, outputTokens, totalTokens };
}

function buildConversationContents(history = [], currentParts = []) {
    const contents = [];
    for (const item of history || []) {
        if (!item?.text && (!item?.attachments || item.attachments.length === 0)) continue;
        const role = item.role === 'assistant' ? 'model' : 'user';
        const parts = [];
        if (item.text) parts.push({ text: item.text });
        if (parts.length > 0) {
            contents.push({ role, parts });
        }
    }
    contents.push({ role: 'user', parts: currentParts });
    return contents;
}

const AiFile = require('../models/AiFile');

function getInteractionThinkingLevel(model, configuredLevel = '') {
    const tc = buildThinkingConfig(model, configuredLevel);
    if (!tc || !tc.thinkingLevel) return undefined;
    return String(tc.thinkingLevel).toLowerCase();
}

function isThinkingRejectedError(error) {
    const status = error?.status || error?.statusCode;
    const rawMsg = String(error?.message || '').toLowerCase();
    return status === 400 && (rawMsg.includes('thinking') || rawMsg.includes('thinkinglevel') || rawMsg.includes('thinkingbudget'));
}

async function streamTextWithFallback({
    ai,
    model,
    cfg,
    contents,
    systemInstruction,
    temperature = 0.5,
    tools = null,
    signal = null,
    onChunk = null
}) {
    const buildConfig = (withThinking) => {
        const config = { systemInstruction, temperature };
        if (withThinking) {
            const thinkingConfig = buildThinkingConfig(model, cfg?.thinkingLevel);
            if (thinkingConfig) config.thinkingConfig = thinkingConfig;
        }
        if (Array.isArray(tools) && tools.length > 0) {
            config.tools = tools;
        }
        if (signal) {
            config.abortSignal = signal;
        }
        return config;
    };

    const runAttempt = async (withThinking) => {
        const config = buildConfig(withThinking);
        if (typeof onChunk === 'function' && typeof ai?.models?.generateContentStream === 'function') {
            const stream = await ai.models.generateContentStream({ model, contents, config });
            let fullText = '';
            let finalUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
            let finalCandidate = null;

            for await (const chunk of stream) {
                if (signal?.aborted) {
                    throw new ConversaAiError('Generation stopped by user.', 499, 'REQUEST_ABORTED');
                }
                const piece = typeof chunk?.text === 'string'
                    ? chunk.text
                    : (chunk?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('');
                if (piece) {
                    fullText += piece;
                    onChunk(piece);
                }
                if (chunk?.usageMetadata) {
                    finalUsage = extractUsage(chunk.usageMetadata);
                }
                if (chunk?.candidates?.[0]) {
                    finalCandidate = chunk.candidates[0];
                }
            }
            return { text: fullText.trim(), usage: finalUsage, candidate: finalCandidate };
        }

        const res = await ai.models.generateContent({ model, contents, config });
        const text = typeof res?.text === 'string'
            ? res.text.trim()
            : (res?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || '').join('').trim();
        if (text && typeof onChunk === 'function') {
            onChunk(text);
        }
        return {
            text,
            usage: extractUsage(res?.usageMetadata),
            candidate: res?.candidates?.[0] || null
        };
    };

    try {
        return await runAttempt(true);
    } catch (err) {
        if (isThinkingRejectedError(err)) {
            return await runAttempt(false);
        }
        throw err;
    }
}

async function loadOwnedFiles({ userId, fileIds = [], kind = null }) {
    if (!Array.isArray(fileIds) || fileIds.length === 0) return [];
    const query = { _id: { $in: fileIds }, userId };
    if (kind) query.kind = kind;
    return AiFile.find(query).select('+data').lean();
}

module.exports = {
    ConversaAiError,
    sanitizeDetail,
    isLocationUnsupportedError,
    mapSdkError,
    createSdkClient,
    buildThinkingConfig,
    getInteractionThinkingLevel,
    isThinkingRejectedError,
    requireConfiguredModels,
    executeWithConfiguredModels,
    extractUsage,
    buildConversationContents,
    streamTextWithFallback,
    loadOwnedFiles
};
