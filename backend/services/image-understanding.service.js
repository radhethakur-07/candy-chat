const { getAiModelsConfig } = require('../config/aiConfig');
const {
    executeWithConfiguredModels,
    buildConversationContents,
    streamTextWithFallback,
    loadOwnedFiles,
    ConversaAiError
} = require('./conversa-client.service');

const VISION_SYSTEM_PROMPT = [
    'You are Conversa AI, a precise multimodal visual analysis assistant.',
    'Analyze the uploaded image(s) carefully: describe visual details, explain charts or UI screenshots, and transcribe visible text accurately when requested.',
    'If text or parts of an image are blurry or unreadable, explicitly say so rather than guessing.'
].join(' ');

async function analyzeImages({
    userId,
    prompt,
    imageFileIds = [],
    history = [],
    signal = null,
    onChunk = null
}) {
    const modelsCfg = getAiModelsConfig();
    const files = await loadOwnedFiles({ userId, fileIds: imageFileIds });
    const imageFiles = files.filter((f) => f?.data && f.mimeType?.startsWith('image/'));

    if (imageFiles.length === 0) {
        throw new ConversaAiError(
            'No accessible image attachment was found for analysis. Please upload an image first.',
            400,
            'IMAGE_REQUIRED'
        );
    }

    const parts = [
        ...imageFiles.map((f) => ({
            inlineData: {
                mimeType: f.mimeType,
                data: f.data.toString('base64')
            }
        })),
        { text: prompt || 'Analyze this image and extract any key details or visible text.' }
    ];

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
                systemInstruction: VISION_SYSTEM_PROMPT,
                temperature: 0.35,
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

module.exports = { analyzeImages };
