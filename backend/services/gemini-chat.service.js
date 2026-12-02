const {
    executeWithConfiguredModels,
    buildConversationContents,
    streamTextWithFallback,
    getInteractionThinkingLevel,
    isLocationUnsupportedError,
    extractUsage,
    ConversaAiError
} = require('./conversa-client.service');
const { getAiModelsConfig } = require('../config/aiConfig');

function getSystemPromptForIntent(intent) {
    if (intent === 'coding') {
        return [
            'You are Conversa AI, a senior software architect and coding assistant.',
            'Write clean, secure, production-ready code with clear Markdown code blocks labeled by language (e.g. ```javascript, ```python, ```html).',
            'When generating project structures, show file paths and complete runnable snippets.',
            'Clearly explain architecture, fixes, edge cases, and time/space trade-offs where useful.',
            'IMPORTANT: Clearly note that generated code is provided for the user to inspect and run in their own local/sandbox environment and is never executed on Candy Chat servers.'
        ].join(' ');
    }

    if (intent === 'writing') {
        return [
            'You are Conversa AI, an expert editor and writing assistant.',
            'Craft clear, natural, well-structured emails, reports, resumes, captions, social posts, and rewritten drafts.',
            'Match the requested tone, audience, and format directly without unnecessary filler.'
        ].join(' ');
    }

    return [
        'You are Conversa AI, a thoughtful, concise, accurate AI assistant integrated inside Candy Chat.',
        'Format answers cleanly using Markdown (headings, bullet lists, tables, and fenced code blocks where appropriate).',
        'Ask helpful follow-up questions only when genuinely useful, and never fabricate facts or external tool outputs.'
    ].join(' ');
}

function getTemperatureForIntent(intent) {
    if (intent === 'coding') return 0.25;
    if (intent === 'writing') return 0.65;
    return 0.5;
}

async function runViaInteractionsApi({
    ai,
    model,
    prompt,
    systemInstruction,
    temperature,
    thinkingLevel,
    previousInteractionId,
    signal,
    onChunk
}) {
    if (!ai?.interactions || typeof ai.interactions.create !== 'function') {
        return null;
    }

    const generationConfig = { temperature };
    if (thinkingLevel) {
        generationConfig.thinking_level = thinkingLevel;
    }

    const baseParams = {
        model,
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: generationConfig,
        store: true
    };
    if (previousInteractionId) {
        baseParams.previous_interaction_id = previousInteractionId;
    }

    if (typeof onChunk === 'function') {
        const stream = await ai.interactions.create({ ...baseParams, stream: true }, signal ? { signal } : undefined);
        let fullText = '';
        let interactionId = '';
        let usage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

        for await (const event of stream) {
            if (signal?.aborted) {
                throw new ConversaAiError('Generation stopped by user.', 499, 'REQUEST_ABORTED');
            }
            if (event?.event_type === 'step.delta' && event?.delta?.type === 'text' && event.delta.text) {
                fullText += event.delta.text;
                onChunk(event.delta.text);
            } else if (event?.event_type === 'interaction.completed' && event?.interaction) {
                interactionId = event.interaction.id || interactionId;
                if (event.interaction.usage) {
                    usage = extractUsage(event.interaction.usage);
                }
                if (!fullText && event.interaction.output_text) {
                    fullText = event.interaction.output_text;
                    onChunk(fullText);
                }
            }
        }
        return { text: fullText.trim(), interactionId, usage };
    }

    const interaction = await ai.interactions.create(baseParams, signal ? { signal } : undefined);
    return {
        text: String(interaction?.output_text || '').trim(),
        interactionId: interaction?.id || '',
        usage: extractUsage(interaction?.usage)
    };
}

/**
 * Generates conversational, coding, or writing responses using Gemini Interactions API
 * when supported, gracefully falling back to generateContent with conversation history.
 */
async function generateChatResponse({
    prompt,
    intent = 'general_chat',
    history = [],
    previousInteractionId = '',
    signal = null,
    onChunk = null
}) {
    const modelsCfg = getAiModelsConfig();
    const systemInstruction = getSystemPromptForIntent(intent);
    const temperature = getTemperatureForIntent(intent);

    return executeWithConfiguredModels({
        primaryModel: modelsCfg.chatModel,
        fallbacks: modelsCfg.chatFallbacks,
        envHint: 'GEMINI_MODEL or CONVERSA_CHAT_MODEL',
        signal,
        runner: async ({ ai, model, cfg }) => {
            if (cfg.preferInteractionsApi) {
                try {
                    const interactionRes = await runViaInteractionsApi({
                        ai,
                        model,
                        prompt,
                        systemInstruction,
                        temperature,
                        thinkingLevel: getInteractionThinkingLevel(model, cfg.thinkingLevel),
                        previousInteractionId,
                        signal,
                        onChunk
                    });
                    if (interactionRes && interactionRes.text) {
                        return {
                            text: interactionRes.text,
                            modelUsed: model,
                            interactionId: interactionRes.interactionId || '',
                            usage: interactionRes.usage
                        };
                    }
                } catch (interactionErr) {
                    if (interactionErr?.code === 'REQUEST_ABORTED') throw interactionErr;
                    const status = interactionErr?.status || interactionErr?.statusCode;
                    const rawMsg = String(interactionErr?.message || '').toLowerCase();
                    if (isLocationUnsupportedError(status, rawMsg)) {
                        throw interactionErr;
                    }
                    // Fall through to generateContent if Interactions API is not supported for this model/tier
                    if (status !== 400 && status !== 404 && status !== 501) {
                        throw interactionErr;
                    }
                }
            }

            const contents = buildConversationContents(history, [{ text: prompt }]);
            const res = await streamTextWithFallback({
                ai,
                model,
                cfg,
                contents,
                systemInstruction,
                temperature,
                signal,
                onChunk
            });
            return {
                text: res.text,
                modelUsed: model,
                interactionId: '',
                usage: res.usage
            };
        }
    });
}

module.exports = {
    generateChatResponse,
    getSystemPromptForIntent
};
