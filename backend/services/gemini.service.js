const { GoogleGenAI } = require('@google/genai');

const MAX_TRANSLATE_CHARS = 5000;
const MAX_SUMMARY_CHUNK_CHARS = 18000;
const DEFAULT_TIMEOUT_MS = 45000;
const FALLBACK_CACHE_TTL_MS = 15 * 60 * 1000;

let resolvedModelCache = null; // { envSig, model, apiVersion, expiresAt }

const SUPPORTED_LANGUAGES = [
    'English',
    'Hindi',
    'Spanish',
    'French',
    'German',
    'Japanese',
    'Chinese',
    'Arabic',
    'Portuguese',
    'Bengali',
    'Korean',
    'Italian',
    'Russian',
    'Tamil',
    'Telugu',
    'Marathi',
    'Urdu'
];

class AiServiceError extends Error {
    constructor(message, statusCode = 500, code = 'AI_ERROR') {
        super(message);
        this.name = 'AiServiceError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function normalizeModelName(raw) {
    return String(raw || '')
        .trim()
        .replace(/^['"]+|['"]+$/g, '')
        .replace(/^models\//i, '')
        .trim();
}

function getConfiguredModelName() {
    return normalizeModelName(process.env.GEMINI_MODEL);
}

function getFallbackModelsFromEnv() {
    const raw = String(process.env.GEMINI_FALLBACK_MODELS || '').trim();
    if (!raw) return [];
    const primary = getConfiguredModelName();
    return [...new Set(
        raw
            .split(',')
            .map((entry) => normalizeModelName(entry))
            .filter((entry) => entry && entry !== primary)
    )];
}

function getModelName() {
    return getConfiguredModelName() || null;
}

function getEnvSignature() {
    return [
        (process.env.GEMINI_API_KEY || '').trim(),
        getConfiguredModelName(),
        String(process.env.GEMINI_FALLBACK_MODELS || '').trim(),
        (process.env.GEMINI_API_VERSION || '').trim(),
        (process.env.GEMINI_THINKING_LEVEL || '').trim(),
        String(process.env.GEMINI_BASE_URL || '').trim()
    ].join('|');
}

function getActiveCachedTarget(envSig = getEnvSignature()) {
    if (!resolvedModelCache || resolvedModelCache.envSig !== envSig) {
        return null;
    }
    if (resolvedModelCache.expiresAt && Date.now() >= resolvedModelCache.expiresAt) {
        resolvedModelCache = null;
        return null;
    }
    return resolvedModelCache;
}

function getEffectiveModelName() {
    const cached = getActiveCachedTarget();
    return cached ? cached.model : getModelName();
}

function isConfigured() {
    return Boolean(
        process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY.trim() &&
        getConfiguredModelName()
    );
}

function getApiKeyOrThrow() {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
        throw new AiServiceError(
            'Gemini AI is not configured on the server. Set GEMINI_API_KEY in backend/.env or environment variables.',
            503,
            'AI_NOT_CONFIGURED'
        );
    }
    return apiKey;
}

function getConfiguredModelOrThrow() {
    const model = getConfiguredModelName();
    if (!model) {
        throw new AiServiceError(
            'Gemini AI model is not configured on the server. Set GEMINI_MODEL in backend/.env or environment variables.',
            503,
            'AI_NOT_CONFIGURED'
        );
    }
    return model;
}

function getTimeoutMs() {
    const raw = Number(process.env.GEMINI_TIMEOUT_MS);
    return Number.isFinite(raw) && raw >= 5000 ? Math.min(raw, 120000) : DEFAULT_TIMEOUT_MS;
}

function createClient(apiKey, apiVersion) {
    // @google/genai 3.x defaults to v1; explicitly pass apiVersion (default v1beta) and generous timeout
    // so responseMimeType, systemInstruction, and thinkingConfig behave consistently.
    const httpOptions = { timeout: getTimeoutMs() };
    const customBaseUrl = String(process.env.GEMINI_BASE_URL || '').trim().replace(/\/+$/, '');
    if (customBaseUrl) {
        httpOptions.baseUrl = customBaseUrl;
    }
    const opts = { apiKey, httpOptions };
    if (apiVersion) {
        opts.apiVersion = apiVersion;
        httpOptions.apiVersion = apiVersion;
    }
    return new GoogleGenAI(opts);
}

function getApiVersionsToTry() {
    const configuredVersion = (process.env.GEMINI_API_VERSION || '').trim();
    const versions = [];
    if (configuredVersion) versions.push(configuredVersion);
    if (!versions.includes('v1beta')) versions.push('v1beta');
    if (!versions.includes('v1')) versions.push('v1');
    return versions;
}

function buildThinkingConfig(model) {
    const customLevel = String(process.env.GEMINI_THINKING_LEVEL || '').trim().toUpperCase();
    if (customLevel && customLevel !== 'AUTO') {
        if (customLevel === 'OFF' || customLevel === '0') {
            return { thinkingBudget: 0 };
        }
        return { thinkingLevel: customLevel };
    }

    // Per official Gemini docs: 3.5-flash-lite supports MINIMAL, while 3.8-flash and 4.x
    // models support LOW as their lowest thinkingLevel (MINIMAL causes 400 on 3.8/4.x).
    if (/^gemini-2\.5-flash/i.test(model)) {
        return { thinkingBudget: 0 };
    }
    if (/^gemini-3\.[15].*flash-lite/i.test(model) || /flash-lite/i.test(model)) {
        return { thinkingLevel: 'MINIMAL' };
    }
    if (/^gemini-(?:3|4)/i.test(model)) {
        return { thinkingLevel: 'LOW' };
    }
    return null;
}

function sanitizeErrorDetail(message) {
    return String(message || '')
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

function isTimeoutError(status, rawMsg, errorName = '') {
    return (
        status === 504 ||
        errorName === 'AbortError' ||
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
    if (isLocationUnsupportedError(status, rawMsg)) return false;
    if (status === 404) return true;
    return (
        rawMsg.includes('not found') ||
        rawMsg.includes('is not supported for generatecontent') ||
        rawMsg.includes('unknown model') ||
        rawMsg.includes('invalid model') ||
        rawMsg.includes('does not exist') ||
        rawMsg.includes('unsupported model') ||
        rawMsg.includes('no longer available') ||
        rawMsg.includes('unknown name "responsemimetype"') ||
        rawMsg.includes('unknown name "systeminstruction"') ||
        rawMsg.includes('json mode is not enabled') ||
        rawMsg.includes('developer instruction is not enabled')
    );
}

function parseJsonResponse(rawText) {
    if (!rawText || typeof rawText !== 'string') {
        throw new AiServiceError('AI returned an empty response. Please try again.', 502, 'AI_EMPTY_RESPONSE');
    }
    const cleaned = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    try {
        return JSON.parse(cleaned);
    } catch {
        throw new AiServiceError('AI returned an unexpected format. Please try again.', 502, 'AI_PARSE_ERROR');
    }
}

function mapGeminiError(error, attemptedModel = getModelName()) {
    if (error instanceof AiServiceError) return error;

    const status = error?.status || error?.statusCode;
    const rawMsg = String(error?.message || '').toLowerCase();
    const detail = sanitizeErrorDetail(error?.message || error);
    console.error('❌ Gemini API Error:', status || 'unknown', detail);

    if (isAuthError(status, rawMsg)) {
        return new AiServiceError(
            'Gemini AI authentication failed. Please verify GEMINI_API_KEY in server environment variables.',
            503,
            'AI_AUTH_ERROR'
        );
    }
    if (isLocationUnsupportedError(status, rawMsg)) {
        return new AiServiceError(
            'Gemini API blocked this server IP/region ("User location is not supported"). Host the backend in a supported region (e.g. Render US Oregon/Virginia) or set GEMINI_BASE_URL to a proxy in a supported region.',
            503,
            'AI_REGION_UNSUPPORTED'
        );
    }
    if (isRateLimitError(status, rawMsg)) {
        return new AiServiceError(
            `Gemini AI quota or rate limit reached${detail ? ` (${detail})` : ''}. Please wait a moment and try again.`,
            429,
            'AI_RATE_LIMITED'
        );
    }
    if (isTimeoutError(status, rawMsg, error?.name)) {
        return new AiServiceError(
            `Gemini AI timed out on "${attemptedModel || 'configured model'}"${detail ? ` (${detail})` : ''}. Please try again or configure a faster Flash-Lite model in GEMINI_MODEL.`,
            504,
            'AI_TIMEOUT'
        );
    }
    if (isOverloadError(status, rawMsg)) {
        return new AiServiceError(
            `Gemini AI service is temporarily busy${attemptedModel ? ` on "${attemptedModel}"` : ''}${detail ? ` (${detail})` : ''}. Please try again in a moment.`,
            503,
            'AI_UNAVAILABLE'
        );
    }
    if (isModelUnavailableError(status, rawMsg)) {
        return new AiServiceError(
            `Configured GEMINI_MODEL "${attemptedModel || ''}" is unavailable${detail ? ` (${detail})` : ''}. Check GEMINI_MODEL in backend/.env or server environment variables.`,
            502,
            'AI_MODEL_ERROR'
        );
    }
    return new AiServiceError(
        `Unable to complete AI request right now${detail ? ` (${detail})` : ''}. Please try again.`,
        502,
        'AI_UPSTREAM_ERROR'
    );
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJson({ systemInstruction, contents, temperature = 0.3 }) {
    const apiKey = getApiKeyOrThrow();
    const configuredModel = getConfiguredModelOrThrow();
    const envFallbacks = getFallbackModelsFromEnv();
    const envSig = getEnvSignature();
    const versionsToTry = getApiVersionsToTry();

    if (resolvedModelCache && resolvedModelCache.envSig !== envSig) {
        resolvedModelCache = null;
    }

    const attempts = [];
    const seen = new Set();
    const pushAttempt = (model, apiVersion, { isRetry = false, skipThinkingConfig = false } = {}) => {
        const cleanModel = normalizeModelName(model);
        if (!cleanModel || !apiVersion) return;
        const key = `${apiVersion}:${cleanModel}:${isRetry ? 'r' : 'n'}:${skipThinkingConfig ? 'nt' : 'tc'}`;
        if (seen.has(key)) return;
        seen.add(key);
        attempts.push({ model: cleanModel, apiVersion, isRetry, skipThinkingConfig });
    };

    const cachedTarget = getActiveCachedTarget(envSig);
    if (cachedTarget) {
        pushAttempt(cachedTarget.model, cachedTarget.apiVersion);
    }

    for (const model of [configuredModel, ...envFallbacks]) {
        for (const version of versionsToTry) {
            pushAttempt(model, version);
        }
    }

    let reportFailure = null;
    let didTransientRetry = false;
    const retryDelayRaw = Number(process.env.GEMINI_RETRY_DELAY_MS ?? 600);
    const retryDelayMs = Number.isFinite(retryDelayRaw) ? Math.min(Math.max(retryDelayRaw, 0), 3000) : 600;

    while (attempts.length > 0) {
        const { model, apiVersion, isRetry, skipThinkingConfig } = attempts.shift();
        if (isRetry && retryDelayMs > 0) {
            await sleep(retryDelayMs);
        }

        const config = {
            systemInstruction,
            temperature,
            responseMimeType: 'application/json'
        };
        if (!skipThinkingConfig) {
            const thinkingConfig = buildThinkingConfig(model);
            if (thinkingConfig) {
                config.thinkingConfig = thinkingConfig;
            }
        }

        try {
            const ai = createClient(apiKey, apiVersion);
            const response = await ai.models.generateContent({
                model,
                contents,
                config
            });
            const parsed = parseJsonResponse(response?.text);
            const isFallback = model !== configuredModel;
            if (!resolvedModelCache || resolvedModelCache.model !== model || resolvedModelCache.apiVersion !== apiVersion) {
                if (isFallback) {
                    console.warn(`⚠️ Primary GEMINI_MODEL "${configuredModel}" failed; using env fallback "${model}" (${apiVersion}).`);
                }
                resolvedModelCache = {
                    envSig,
                    model,
                    apiVersion,
                    expiresAt: isFallback ? Date.now() + FALLBACK_CACHE_TTL_MS : Infinity
                };
            }
            return parsed;
        } catch (error) {
            if (error instanceof AiServiceError) throw error;

            const status = error?.status || error?.statusCode;
            const rawMsg = String(error?.message || '').toLowerCase();

            if (resolvedModelCache && resolvedModelCache.model === model && resolvedModelCache.apiVersion === apiVersion) {
                resolvedModelCache = null;
            }

            // Authentication and server-location restrictions apply globally across all models -> fail immediately
            if (isAuthError(status, rawMsg) || isLocationUnsupportedError(status, rawMsg)) {
                throw mapGeminiError(error, model);
            }

            // If a custom/future model rejects thinkingConfig, immediately retry the same model without thinkingConfig
            if (status === 400 && !skipThinkingConfig && (rawMsg.includes('thinking') || rawMsg.includes('thinkinglevel') || rawMsg.includes('thinkingbudget'))) {
                attempts.unshift({ model, apiVersion, isRetry: false, skipThinkingConfig: true });
                continue;
            }

            const timedOut = isTimeoutError(status, rawMsg, error?.name);
            const overload = isOverloadError(status, rawMsg);
            const rateLimited = isRateLimitError(status, rawMsg);
            const modelUnavailable = isModelUnavailableError(status, rawMsg);

            if (!timedOut && !overload && !rateLimited && !modelUnavailable) {
                throw mapGeminiError(error, model);
            }

            if (!reportFailure || (!modelUnavailable && (timedOut || overload || rateLimited))) {
                reportFailure = { error, model };
            }

            console.warn(
                `⚠️ Gemini attempt failed for "${model}" (${apiVersion}) [status=${status || 'err'}]:`,
                sanitizeErrorDetail(error?.message || error)
            );

            // Skip switching v1beta <-> v1 for the exact same model on capacity/timeout/rate-limit errors
            if (timedOut || overload || rateLimited) {
                for (let i = attempts.length - 1; i >= 0; i -= 1) {
                    if (attempts[i].model === model && !attempts[i].isRetry) {
                        attempts.splice(i, 1);
                    }
                }
            }

            // One short retry on transient 503/504 after all env-configured models have been tried
            if (attempts.length === 0 && (timedOut || overload) && !didTransientRetry) {
                didTransientRetry = true;
                pushAttempt(configuredModel, versionsToTry[0], { isRetry: true });
            }
        }
    }

    throw mapGeminiError(reportFailure?.error, reportFailure?.model || configuredModel);
}

/**
 * Translates a chat message into the target language without altering stored messages.
 */
async function translateMessage({ text, targetLanguage }) {
    const trimmedText = typeof text === 'string' ? text.trim() : '';
    if (!trimmedText) {
        throw new AiServiceError('No text available in this message to translate.', 400, 'INVALID_TEXT');
    }
    if (trimmedText.length > MAX_TRANSLATE_CHARS) {
        throw new AiServiceError(`Message exceeds maximum translation length (${MAX_TRANSLATE_CHARS} characters).`, 400, 'TEXT_TOO_LONG');
    }

    const cleanLang = typeof targetLanguage === 'string' ? targetLanguage.trim() : '';
    if (!cleanLang || cleanLang.length > 40) {
        throw new AiServiceError('Please select a valid target language.', 400, 'INVALID_LANGUAGE');
    }

    const result = await generateJson({
        systemInstruction: [
            'You are a precise chat message translator.',
            'Translate the user message into the requested target language.',
            'Preserve original meaning, conversational tone, formatting, line breaks, and emojis.',
            'Handle short phrases, long paragraphs, slang, and mixed-language text naturally.',
            'Do not add commentary or explanations.',
            'Return strict JSON with keys: "translatedText" (string), "detectedSourceLanguage" (string).'
        ].join(' '),
        contents: JSON.stringify({ targetLanguage: cleanLang, message: trimmedText }),
        temperature: 0.2
    });

    const translatedText = typeof result?.translatedText === 'string' ? result.translatedText.trim() : '';
    if (!translatedText) {
        throw new AiServiceError('Translation returned an empty result. Please try again.', 502, 'AI_EMPTY_RESPONSE');
    }

    return {
        translatedText,
        detectedSourceLanguage: typeof result?.detectedSourceLanguage === 'string' ? result.detectedSourceLanguage.trim() : 'Auto',
        targetLanguage: cleanLang
    };
}

function formatMessagesForPrompt(messages) {
    return messages.map((msg, idx) => {
        const speaker = (msg.senderName || msg.senderEmail || 'Participant').trim();
        const time = msg.time ? `[${msg.time}] ` : '';
        const textPart = (msg.text || '').trim();
        const attachmentPart = msg.attachment ? ` [attached ${msg.attachmentType || 'file'}: ${msg.fileName || 'file'}]` : '';
        return `${idx + 1}. ${time}${speaker}: ${textPart}${attachmentPart}`.trim();
    });
}

function chunkLines(lines, maxChars) {
    const chunks = [];
    let current = [];
    let currentLength = 0;

    for (const line of lines) {
        const addLen = line.length + 1;
        if (current.length > 0 && currentLength + addLen > maxChars) {
            chunks.push(current.join('\n'));
            current = [line];
            currentLength = addLen;
        } else {
            current.push(line);
            currentLength += addLen;
        }
    }
    if (current.length > 0) chunks.push(current.join('\n'));
    return chunks;
}

function normalizeStringList(value) {
    if (!Array.isArray(value)) return [];
    return value
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean);
}

/**
 * Summarizes a conversation into structured overview, key points, decisions, pending questions, and action items.
 */
async function summarizeConversation({ messages, totalMessages, isPartial }) {
    const textMessages = (messages || []).filter((m) => (m.text && m.text.trim()) || m.attachment);
    if (textMessages.length === 0) {
        throw new AiServiceError('There are no messages in this conversation to summarize yet.', 400, 'EMPTY_CONVERSATION');
    }

    const formattedLines = formatMessagesForPrompt(textMessages);
    const chunks = chunkLines(formattedLines, MAX_SUMMARY_CHUNK_CHARS);

    const summaryInstruction = [
        'You are a careful conversation summarizer.',
        'Summarize ONLY facts explicitly present in the provided chat transcript.',
        'Never invent details, names, dates, decisions, or action items.',
        'Avoid unnecessary repetition.',
        'Return strict JSON with keys:',
        '- "overview": string (2-4 concise sentences covering the overall discussion),',
        '- "keyPoints": string[] (up to 6 concrete discussion points),',
        '- "decisions": string[] (explicit decisions agreed upon, empty array if none),',
        '- "pendingQuestions": string[] (unanswered questions raised in the chat, empty array if none),',
        '- "actionItems": string[] (tasks or next steps mentioned with owners if stated, empty array if none).'
    ].join(' ');

    let rawSummary;
    if (chunks.length === 1) {
        rawSummary = await generateJson({
            systemInstruction: summaryInstruction,
            contents: `Chat transcript (${textMessages.length} messages):\n\n${chunks[0]}`,
            temperature: 0.2
        });
    } else {
        const partialSummaries = [];
        for (let i = 0; i < chunks.length; i++) {
            const partial = await generateJson({
                systemInstruction: summaryInstruction,
                contents: `Segment ${i + 1} of ${chunks.length}:\n\n${chunks[i]}`,
                temperature: 0.2
            });
            partialSummaries.push({ segment: i + 1, ...partial });
        }
        rawSummary = await generateJson({
            systemInstruction: [
                summaryInstruction,
                'Merge the following sequential segment summaries into one cohesive, deduplicated summary without inventing any new facts.'
            ].join(' '),
            contents: JSON.stringify(partialSummaries),
            temperature: 0.2
        });
    }

    const total = typeof totalMessages === 'number' ? totalMessages : textMessages.length;
    const analyzed = textMessages.length;
    const partialFlag = Boolean(isPartial || total > analyzed);

    return {
        overview: typeof rawSummary?.overview === 'string' && rawSummary.overview.trim()
            ? rawSummary.overview.trim()
            : 'Summary generated for the available messages.',
        keyPoints: normalizeStringList(rawSummary?.keyPoints),
        decisions: normalizeStringList(rawSummary?.decisions),
        pendingQuestions: normalizeStringList(rawSummary?.pendingQuestions),
        actionItems: normalizeStringList(rawSummary?.actionItems),
        meta: {
            totalMessages: total,
            analyzedMessages: analyzed,
            chunksProcessed: chunks.length,
            isPartial: partialFlag,
            note: partialFlag
                ? `Summarized the latest ${analyzed} of ${total} messages in this conversation.`
                : `Summarized all ${analyzed} messages in this conversation.`
        }
    };
}

/**
 * Generates three contextual smart replies (Friendly, Professional, Casual) without sending anything automatically.
 */
async function generateSmartReplies({ messages, currentUserId, currentUserEmail, currentUserName }) {
    const relevant = (messages || [])
        .filter((m) => (m.text && m.text.trim()) || m.attachment)
        .slice(-20);

    if (relevant.length === 0) {
        return {
            noReplyNeeded: true,
            contextNote: 'Start the conversation first—there are no incoming messages to reply to yet.',
            suggestions: [
                { tone: 'Friendly', text: 'Hey! Hope your day is going great 😊' },
                { tone: 'Professional', text: 'Hello! Let me know when you have a moment to connect.' },
                { tone: 'Casual', text: 'Hey there, what’s up?' }
            ]
        };
    }

    const transcript = relevant.map((msg) => {
        const isCurrentUser =
            (msg.senderId && currentUserId && msg.senderId === currentUserId) ||
            (msg.senderEmail && currentUserEmail && msg.senderEmail.toLowerCase() === currentUserEmail.toLowerCase());
        const speakerLabel = isCurrentUser
            ? `${currentUserName || 'Me'} (Me)`
            : `${msg.senderName || 'Contact'} (Other)`;
        const content = (msg.text || '').trim() || `[Attachment: ${msg.fileName || msg.attachmentType || 'file'}]`;
        return `${speakerLabel}: ${content}`;
    }).join('\n');

    const lastMsg = relevant[relevant.length - 1];
    const lastIsMine =
        (lastMsg.senderId && currentUserId && lastMsg.senderId === currentUserId) ||
        (lastMsg.senderEmail && currentUserEmail && lastMsg.senderEmail.toLowerCase() === currentUserEmail.toLowerCase());

    const result = await generateJson({
        systemInstruction: [
            'You are a smart reply assistant for a chat application.',
            'Given the recent conversation transcript, generate 3 natural, concise reply options for "(Me)" to send next.',
            'Match the language of the latest messages where appropriate.',
            'Avoid repetitive or robotic phrasing; keep replies natural and human.',
            'If the latest message already closes the topic (e.g., "thanks", "ok", "bye") or "(Me)" sent the very last message and may not need a reply, set "noReplyNeeded": true and explain briefly in "contextNote", while still providing 3 helpful optional follow-up or polite closing replies.',
            'Return strict JSON with keys:',
            '- "noReplyNeeded": boolean,',
            '- "contextNote": string (short 1-line note, empty string if a reply is clearly expected),',
            '- "suggestions": array of exactly 3 objects, with tones in order "Friendly", "Professional", "Casual", each having { "tone": string, "text": string }.'
        ].join(' '),
        contents: `Recent conversation (latest message sent by ${lastIsMine ? 'Me' : 'Other'}):\n\n${transcript}`,
        temperature: 0.65
    });

    const tones = ['Friendly', 'Professional', 'Casual'];
    const rawSuggestions = Array.isArray(result?.suggestions) ? result.suggestions : [];
    const suggestions = tones.map((tone, idx) => {
        const matched = rawSuggestions.find((s) => String(s?.tone || '').toLowerCase() === tone.toLowerCase()) || rawSuggestions[idx];
        const text = typeof matched?.text === 'string' ? matched.text.trim() : '';
        return {
            tone,
            text: text || (tone === 'Friendly' ? 'Sounds good! 😊' : tone === 'Professional' ? 'Understood, thank you.' : 'Got it, thanks!')
        };
    });

    return {
        noReplyNeeded: Boolean(result?.noReplyNeeded),
        contextNote: typeof result?.contextNote === 'string' ? result.contextNote.trim() : '',
        suggestions
    };
}

module.exports = {
    AiServiceError,
    SUPPORTED_LANGUAGES,
    isConfigured,
    getModelName,
    getEffectiveModelName,
    translateMessage,
    summarizeConversation,
    generateSmartReplies
};
