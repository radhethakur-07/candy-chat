const { GoogleGenAI } = require('@google/genai');

const DEFAULT_MODEL = 'gemini-3.8-flash';
const FALLBACK_FLASH_MODELS = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-3-flash-preview',
    'gemini-flash-latest',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-3.8-flash'
];
const MAX_TRANSLATE_CHARS = 5000;
const MAX_SUMMARY_CHUNK_CHARS = 18000;
const MAX_FALLBACK_ATTEMPTS = 10;
const FALLBACK_CACHE_TTL_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15000;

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

function getModelName() {
    return getConfiguredModelName() || DEFAULT_MODEL;
}

function getEnvSignature() {
    return [
        (process.env.GEMINI_API_KEY || '').trim(),
        getConfiguredModelName(),
        (process.env.GEMINI_API_VERSION || '').trim()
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
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
}

function getApiKeyOrThrow() {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
        throw new AiServiceError(
            'Gemini AI is not configured on the server. Set GEMINI_API_KEY in backend/.env to enable AI features.',
            503,
            'AI_NOT_CONFIGURED'
        );
    }
    return apiKey;
}

function createClient(apiKey, apiVersion) {
    // @google/genai 3.x defaults to v1; explicitly pass apiVersion (default v1beta) and timeout
    // so responseMimeType, systemInstruction, and preview/lite models resolve quickly.
    const httpOptions = { timeout: REQUEST_TIMEOUT_MS };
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

function isOverloadError(status, rawMsg, errorName = '') {
    return (
        status === 503 ||
        errorName === 'AbortError' ||
        rawMsg.includes('overloaded') ||
        rawMsg.includes('high demand') ||
        rawMsg.includes('service unavailable') ||
        rawMsg.includes('temporarily unavailable') ||
        rawMsg.includes('timed out')
    );
}

function isModelUnavailableError(status, rawMsg) {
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
    if (isRateLimitError(status, rawMsg)) {
        return new AiServiceError(
            `Gemini AI quota or rate limit reached${detail ? ` (${detail})` : ''}. Please wait a moment and try again.`,
            429,
            'AI_RATE_LIMITED'
        );
    }
    if (isOverloadError(status, rawMsg, error?.name)) {
        return new AiServiceError(
            `Gemini AI service is temporarily busy${attemptedModel ? ` (${attemptedModel})` : ''}${detail ? `: ${detail}` : ''}. Please try again in a moment.`,
            503,
            'AI_UNAVAILABLE'
        );
    }
    if (isModelUnavailableError(status, rawMsg)) {
        const envModel = getConfiguredModelName();
        const sourceDesc = envModel
            ? `Configured GEMINI_MODEL "${envModel}"`
            : `Default Gemini model "${attemptedModel || DEFAULT_MODEL}" (GEMINI_MODEL env not set)`;
        return new AiServiceError(
            `${sourceDesc} is unavailable${detail ? ` (${detail})` : ''}. Check GEMINI_MODEL in server environment variables or backend/.env.`,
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

async function discoverFlashModels(apiKey, apiVersion) {
    try {
        const ai = createClient(apiKey, apiVersion);
        if (typeof ai?.models?.list !== 'function') return [];
        const pager = await ai.models.list({ config: { pageSize: 100 } });
        const items = [];
        if (Array.isArray(pager?.page)) {
            items.push(...pager.page);
        } else if (pager && typeof pager[Symbol.asyncIterator] === 'function') {
            for await (const m of pager) {
                items.push(m);
                if (items.length >= 100) break;
            }
        }

        const excluded = /(embedding|aqa|imagen|veo|lyria|robotics|tts|transcribe|-image|image-preview|nano-banana)/i;
        const textModels = items
            .filter((m) => {
                const actions = m?.supportedActions;
                if (Array.isArray(actions) && actions.length > 0 && !actions.includes('generateContent')) {
                    return false;
                }
                const id = normalizeModelName(m?.name);
                return id.startsWith('gemini') && !excluded.test(id);
            })
            .map((m) => normalizeModelName(m.name));

        // Prefer curated Flash models available on this API key first, then other discovered Flash/text models
        const discoveredSet = new Set(textModels);
        const curatedMatches = FALLBACK_FLASH_MODELS.filter((id) => discoveredSet.has(id));
        const flashOnly = textModels.filter((id) => id.includes('flash')).reverse();
        const others = textModels.filter((id) => !id.includes('flash')).reverse();
        return [...new Set([...curatedMatches, ...flashOnly, ...others])];
    } catch (listErr) {
        console.warn('⚠️ Unable to list Gemini models:', sanitizeErrorDetail(listErr?.message || listErr));
        return [];
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJson({ systemInstruction, contents, temperature = 0.3 }) {
    const apiKey = getApiKeyOrThrow();
    const envSig = getEnvSignature();
    const configuredModel = getModelName();
    const versionsToTry = getApiVersionsToTry();

    if (resolvedModelCache && resolvedModelCache.envSig !== envSig) {
        resolvedModelCache = null;
    }

    const attempts = [];
    const seen = new Set();
    const pushAttempt = (model, apiVersion, isRetry = false) => {
        const cleanModel = normalizeModelName(model);
        if (!cleanModel || !apiVersion) return;
        const key = `${apiVersion}:${cleanModel}${isRetry ? ':retry' : ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        attempts.push({ model: cleanModel, apiVersion, isRetry });
    };

    const cachedTarget = getActiveCachedTarget(envSig);
    if (cachedTarget) {
        pushAttempt(cachedTarget.model, cachedTarget.apiVersion);
    }
    for (const version of versionsToTry) {
        pushAttempt(configuredModel, version);
    }

    let reportFailure = null;
    let triedCount = 0;
    let discoveredLoaded = false;
    let didOverloadRetry = false;
    const retryDelayRaw = Number(process.env.GEMINI_RETRY_DELAY_MS ?? 450);
    const retryDelayMs = Number.isFinite(retryDelayRaw) ? Math.min(Math.max(retryDelayRaw, 0), 2000) : 450;

    while (attempts.length > 0 && triedCount < MAX_FALLBACK_ATTEMPTS) {
        const { model, apiVersion, isRetry } = attempts.shift();
        triedCount += 1;
        if (isRetry && retryDelayMs > 0) {
            await sleep(retryDelayMs);
        }

        try {
            const ai = createClient(apiKey, apiVersion);
            const response = await ai.models.generateContent({
                model,
                contents,
                config: {
                    systemInstruction,
                    temperature,
                    responseMimeType: 'application/json'
                }
            });
            const parsed = parseJsonResponse(response?.text);
            const isFallback = model !== configuredModel;
            if (!resolvedModelCache || resolvedModelCache.model !== model || resolvedModelCache.apiVersion !== apiVersion) {
                if (isFallback) {
                    console.warn(`⚠️ Primary model "${configuredModel}" unavailable/busy; switched to "${model}" (${apiVersion}).`);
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

            // Authentication errors affect all models equally -> fail immediately
            if (isAuthError(status, rawMsg)) {
                throw mapGeminiError(error, model);
            }

            const overload = isOverloadError(status, rawMsg, error?.name);
            const rateLimited = isRateLimitError(status, rawMsg);
            const modelUnavailable = isModelUnavailableError(status, rawMsg);

            if (!overload && !rateLimited && !modelUnavailable) {
                throw mapGeminiError(error, model);
            }

            // Preserve overload/rate-limit diagnosis rather than letting a missing fallback overwrite it with 404
            if (!reportFailure || (!modelUnavailable && (overload || rateLimited))) {
                reportFailure = { error, model };
            }

            console.warn(
                `⚠️ Gemini attempt failed for "${model}" (${apiVersion}) [status=${status || 'err'}]:`,
                sanitizeErrorDetail(error?.message || error)
            );

            // Switching v1beta <-> v1 helps 404/endpoint errors, not capacity/quota limits on the same model
            if (overload || rateLimited) {
                for (let i = attempts.length - 1; i >= 0; i -= 1) {
                    if (attempts[i].model === model) attempts.splice(i, 1);
                }
            }

            // Discover key-supported models (Lite models prioritized) once initial attempts exhaust
            if (attempts.length === 0 && !discoveredLoaded) {
                discoveredLoaded = true;
                const discovered = await discoverFlashModels(apiKey, versionsToTry[0]);
                const fallbackPool = discovered.length > 0 ? discovered : FALLBACK_FLASH_MODELS;
                for (const candidate of fallbackPool) {
                    pushAttempt(candidate, versionsToTry[0]);
                    if (versionsToTry[0] !== 'v1beta') {
                        pushAttempt(candidate, 'v1beta');
                    }
                }
            }

            // Final short backoff retry if all candidates experienced transient 503 overload
            if (attempts.length === 0 && overload && !didOverloadRetry && triedCount < MAX_FALLBACK_ATTEMPTS) {
                didOverloadRetry = true;
                pushAttempt(configuredModel, versionsToTry[0], true);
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
