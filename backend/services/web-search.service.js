const { getAiModelsConfig } = require('../config/aiConfig');
const {
    executeWithConfiguredModels,
    buildConversationContents,
    streamTextWithFallback
} = require('./conversa-client.service');

const SEARCH_SYSTEM_PROMPT = [
    'You are Conversa AI, a live web-research assistant powered by Google Search grounding.',
    'Answer with current, verified information backed by search results.',
    'Clearly separate verified sourced facts from general background reasoning, and do not invent URLs or claim live lookup succeeded if no sources were retrieved.'
].join(' ');

function extractGroundingMetadata(candidate) {
    const meta = candidate?.groundingMetadata || {};
    const searchQueries = Array.isArray(meta.webSearchQueries)
        ? meta.webSearchQueries.map((q) => String(q).trim()).filter(Boolean)
        : [];

    const rawChunks = Array.isArray(meta.groundingChunks) ? meta.groundingChunks : [];
    const seenUrls = new Set();
    const citations = [];

    for (const chunk of rawChunks) {
        const web = chunk?.web;
        const url = String(web?.uri || '').trim();
        if (!url || !/^https?:\/\//i.test(url) || seenUrls.has(url)) continue;
        seenUrls.add(url);

        let domain = '';
        try {
            domain = new URL(url).hostname.replace(/^www\./i, '');
        } catch {
            domain = '';
        }

        citations.push({
            title: String(web?.title || domain || 'Web Source').trim().slice(0, 200),
            url,
            domain,
            snippet: ''
        });
    }

    return {
        citations,
        searchQueries,
        grounded: citations.length > 0 || searchQueries.length > 0
    };
}

/**
 * Runs web research using official Google Search grounding tool.
 * Explicitly verifies grounding metadata and informs the user honestly if search was unavailable.
 */
async function performWebResearch({
    prompt,
    history = [],
    signal = null,
    onChunk = null
}) {
    const modelsCfg = getAiModelsConfig();
    const contents = buildConversationContents(history, [{ text: prompt }]);

    return executeWithConfiguredModels({
        primaryModel: modelsCfg.searchModel,
        fallbacks: modelsCfg.searchFallbacks,
        envHint: 'CONVERSA_SEARCH_MODEL or GEMINI_MODEL',
        signal,
        runner: async ({ ai, model, cfg }) => {
            try {
                const res = await streamTextWithFallback({
                    ai,
                    model,
                    cfg,
                    contents,
                    systemInstruction: SEARCH_SYSTEM_PROMPT,
                    temperature: 0.3,
                    tools: [{ googleSearch: {} }],
                    signal,
                    onChunk
                });

                const grounding = extractGroundingMetadata(res.candidate);
                let finalText = res.text;
                if (!grounding.grounded && finalText) {
                    const notice = '\n\n> *Note: Live Google Search grounding did not return verified web citations for this query; the response above reflects model knowledge only.*';
                    finalText += notice;
                    if (typeof onChunk === 'function') onChunk(notice);
                }

                return {
                    text: finalText,
                    citations: grounding.citations,
                    searchQueries: grounding.searchQueries,
                    grounded: grounding.grounded,
                    modelUsed: model,
                    interactionId: '',
                    usage: res.usage
                };
            } catch (toolErr) {
                const status = toolErr?.status || toolErr?.statusCode;
                const msg = String(toolErr?.message || '').toLowerCase();
                // If model rejects googleSearch tool, surface an explicit limitation notice instead of faking search
                if (status === 400 && (msg.includes('google_search') || msg.includes('googlesearch') || msg.includes('tool'))) {
                    const warning = `Live Google Search grounding is unavailable for configured model "${model}" (${msg}). Answering cleanly from general knowledge without live web results:\n\n`;
                    if (typeof onChunk === 'function') onChunk(warning);
                    const fallback = await streamTextWithFallback({
                        ai,
                        model,
                        cfg,
                        contents,
                        systemInstruction: 'Provide helpful verified background context and explicitly state you could not browse live web results.',
                        temperature: 0.4,
                        signal,
                        onChunk
                    });
                    return {
                        text: warning + fallback.text,
                        citations: [],
                        searchQueries: [],
                        grounded: false,
                        modelUsed: model,
                        interactionId: '',
                        usage: fallback.usage
                    };
                }
                throw toolErr;
            }
        }
    });
}

module.exports = {
    performWebResearch,
    extractGroundingMetadata
};
