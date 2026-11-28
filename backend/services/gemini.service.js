const { GoogleGenAI } = require('@google/genai');

const DEFAULT_MODEL = 'gemini-3.8-flash';
const MAX_TRANSLATE_CHARS = 5000;
const MAX_SUMMARY_CHUNK_CHARS = 18000;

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

function getModelName() {
    return (process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
}

function isConfigured() {
    return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
}

function getClient() {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
        throw new AiServiceError(
            'Gemini AI is not configured on the server. Set GEMINI_API_KEY in backend/.env to enable AI features.',
            503,
            'AI_NOT_CONFIGURED'
        );
    }
    return new GoogleGenAI({ apiKey });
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

function mapGeminiError(error) {
    if (error instanceof AiServiceError) return error;

    const status = error?.status || error?.statusCode;
    const rawMsg = String(error?.message || '').toLowerCase();
    console.error('❌ Gemini API Error:', status || 'unknown', error?.message || error);

    if (status === 401 || status === 403 || rawMsg.includes('api key') || rawMsg.includes('permission')) {
        return new AiServiceError(
            'Gemini AI authentication failed. Please verify the server GEMINI_API_KEY configuration.',
            503,
            'AI_AUTH_ERROR'
        );
    }
    if (status === 429 || rawMsg.includes('quota') || rawMsg.includes('rate limit') || rawMsg.includes('resource exhausted')) {
        return new AiServiceError(
            'Gemini AI quota or rate limit reached. Please wait a moment and try again.',
            429,
            'AI_RATE_LIMITED'
        );
    }
    if (status === 404 || rawMsg.includes('not found') || rawMsg.includes('model')) {
        return new AiServiceError(
            `Configured Gemini model "${getModelName()}" is unavailable. Check GEMINI_MODEL in backend/.env.`,
            502,
            'AI_MODEL_ERROR'
        );
    }
    return new AiServiceError('Unable to complete AI request right now. Please try again.', 502, 'AI_UPSTREAM_ERROR');
}

async function generateJson({ systemInstruction, contents, temperature = 0.3 }) {
    const ai = getClient();
    const model = getModelName();
    try {
        const response = await ai.models.generateContent({
            model,
            contents,
            config: {
                systemInstruction,
                temperature,
                responseMimeType: 'application/json'
            }
        });
        return parseJsonResponse(response.text);
    } catch (error) {
        throw mapGeminiError(error);
    }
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
    translateMessage,
    summarizeConversation,
    generateSmartReplies
};
