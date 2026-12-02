const { getAiModelsConfig } = require('../config/aiConfig');
const {
    executeWithConfiguredModels,
    buildConversationContents,
    streamTextWithFallback,
    loadOwnedFiles,
    ConversaAiError
} = require('./conversa-client.service');

const MAX_TEXT_DOC_CHARS = 120000;

const DOCUMENT_SYSTEM_PROMPT = [
    'You are Conversa AI, a careful document and PDF analyst.',
    'Base your summaries, key takeaways, answers, and study notes strictly on the provided document(s).',
    'Cite exact section titles, page details, or file names when visible, and clearly state if information is not present in the document.'
].join(' ');

async function analyzeDocuments({
    userId,
    prompt,
    documentFileIds = [],
    history = [],
    signal = null,
    onChunk = null
}) {
    const modelsCfg = getAiModelsConfig();
    const files = await loadOwnedFiles({ userId, fileIds: documentFileIds, kind: 'upload_document' });

    if (files.length === 0) {
        throw new ConversaAiError(
            'No accessible document or PDF attachment was found. Upload a PDF or text file to analyze.',
            400,
            'DOCUMENT_REQUIRED'
        );
    }

    const parts = [];
    for (const file of files) {
        if (!file?.data) continue;
        if (file.mimeType === 'application/pdf') {
            parts.push({
                inlineData: {
                    mimeType: 'application/pdf',
                    data: file.data.toString('base64')
                }
            });
            parts.push({ text: `[Attached PDF document: ${file.originalName}]` });
        } else {
            let decoded = file.data.toString('utf8');
            let truncatedNote = '';
            if (decoded.length > MAX_TEXT_DOC_CHARS) {
                decoded = decoded.slice(0, MAX_TEXT_DOC_CHARS);
                truncatedNote = `\n[Note: Content truncated at ${MAX_TEXT_DOC_CHARS} characters for processing.]`;
            }
            parts.push({
                text: `=== Document: ${file.originalName} (${file.mimeType}) ===\n${decoded}${truncatedNote}\n=== End Document ===`
            });
        }
    }

    parts.push({
        text: prompt || 'Summarize this document, extract key insights, and list concise bullet-point notes.'
    });

    const contents = buildConversationContents(history, parts);

    return executeWithConfiguredModels({
        primaryModel: modelsCfg.chatModel,
        fallbacks: modelsCfg.chatFallbacks,
        envHint: 'GEMINI_MODEL or CONVERSA_CHAT_MODEL',
        signal,
        runner: async ({ ai, model, cfg }) => {
            const res = await streamTextWithFallback({
                ai,
                model,
                cfg,
                contents,
                systemInstruction: DOCUMENT_SYSTEM_PROMPT,
                temperature: 0.25,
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

module.exports = { analyzeDocuments };
