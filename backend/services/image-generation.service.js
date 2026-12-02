const crypto = require('node:crypto');
const AiFile = require('../models/AiFile');
const { getAiModelsConfig } = require('../config/aiConfig');
const {
    executeWithConfiguredModels,
    extractUsage,
    loadOwnedFiles,
    ConversaAiError
} = require('./conversa-client.service');

const VALID_ASPECT_RATIOS = new Set(['1:1', '16:9', '9:16', '4:3', '3:4']);

function parseAspectRatio(prompt = '', explicitRatio = '') {
    if (VALID_ASPECT_RATIOS.has(explicitRatio)) return explicitRatio;
    const lower = prompt.toLowerCase();
    if (lower.includes('16:9') || lower.includes('widescreen') || lower.includes('landscape') || lower.includes('wallpaper')) {
        return '16:9';
    }
    if (lower.includes('9:16') || lower.includes('portrait') || lower.includes('phone screen') || lower.includes('story')) {
        return '9:16';
    }
    if (lower.includes('4:3')) return '4:3';
    if (lower.includes('3:4')) return '3:4';
    return '1:1';
}

function extractInlineImagesFromResponse(response) {
    const images = [];
    let textNote = '';

    const parts = response?.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
        if (part?.text) {
            textNote += (textNote ? '\n' : '') + part.text;
        }
        const inline = part?.inlineData;
        if (inline?.data && (!inline.mimeType || inline.mimeType.startsWith('image/'))) {
            images.push({
                base64: inline.data,
                mimeType: inline.mimeType || 'image/png'
            });
        }
    }

    return { images, textNote: textNote.trim() };
}

/**
 * Generates or edits an image using a dedicated verified Gemini image-generation model.
 * Never routes image generation through text-only models.
 */
async function generateImage({
    userId,
    conversationId,
    prompt,
    aspectRatio = '',
    referenceImageFileIds = [],
    signal = null
}) {
    const modelsCfg = getAiModelsConfig();
    if (!modelsCfg.imageModel) {
        throw new ConversaAiError(
            'Image generation is not configured on this server. Set CONVERSA_IMAGE_MODEL in backend/.env (for example: gemini-3.1-flash-image or gemini-nano-banana-2.1).',
            503,
            'IMAGE_MODEL_NOT_CONFIGURED'
        );
    }

    const chosenRatio = parseAspectRatio(prompt, aspectRatio);
    const refFiles = await loadOwnedFiles({ userId, fileIds: referenceImageFileIds });
    const refParts = refFiles
        .filter((f) => f?.data && f.mimeType?.startsWith('image/'))
        .slice(0, 2)
        .map((f) => ({
            inlineData: {
                mimeType: f.mimeType,
                data: f.data.toString('base64')
            }
        }));

    const parts = [...refParts, { text: prompt }];

    const sdkResult = await executeWithConfiguredModels({
        primaryModel: modelsCfg.imageModel,
        fallbacks: modelsCfg.imageFallbacks,
        envHint: 'CONVERSA_IMAGE_MODEL',
        signal,
        runner: async ({ ai, model }) => {
            // Try standard Multimodal generateContent first with explicit IMAGE modality
            try {
                const res = await ai.models.generateContent({
                    model,
                    contents: [{ role: 'user', parts }],
                    config: {
                        responseModalities: ['IMAGE', 'TEXT'],
                        imageConfig: { aspectRatio: chosenRatio },
                        abortSignal: signal || undefined
                    }
                });
                const parsed = extractInlineImagesFromResponse(res);
                if (parsed.images.length > 0) {
                    return {
                        ...parsed,
                        modelUsed: model,
                        interactionId: '',
                        usage: extractUsage(res?.usageMetadata)
                    };
                }
            } catch (genErr) {
                if (genErr?.name === 'AbortError' || signal?.aborted) {
                    throw new ConversaAiError('Image generation cancelled.', 499, 'REQUEST_ABORTED');
                }
                const st = genErr?.status || genErr?.statusCode;
                if (st === 401 || st === 403 || st === 429 || st === 503 || st === 504) {
                    throw genErr;
                }
            }

            // Fallback to Gemini Interactions API image output if model is Interactions-native (e.g. Nano Banana)
            if (ai?.interactions && typeof ai.interactions.create === 'function') {
                const inputPayload = refParts.length > 0
                    ? [
                        ...refFiles.slice(0, 2).map((f) => ({
                            type: 'image',
                            mime_type: f.mimeType,
                            data: f.data.toString('base64')
                        })),
                        { type: 'text', text: prompt }
                    ]
                    : prompt;

                const interaction = await ai.interactions.create({
                    model,
                    input: inputPayload,
                    response_modalities: ['IMAGE', 'TEXT'],
                    generation_config: {
                        image_config: { aspect_ratio: chosenRatio }
                    }
                }, signal ? { signal } : undefined);

                const images = [];
                if (interaction?.output_image?.data) {
                    images.push({
                        base64: interaction.output_image.data,
                        mimeType: interaction.output_image.mime_type || 'image/png'
                    });
                }
                if (images.length > 0) {
                    return {
                        images,
                        textNote: String(interaction?.output_text || '').trim(),
                        modelUsed: model,
                        interactionId: interaction?.id || '',
                        usage: extractUsage(interaction?.usage)
                    };
                }
            }

            throw new ConversaAiError(
                `Configured image model "${model}" did not return an image. Check CONVERSA_IMAGE_MODEL or refine your prompt.`,
                502,
                'AI_EMPTY_IMAGE'
            );
        }
    });

    const savedImages = [];
    for (let i = 0; i < sdkResult.images.length; i += 1) {
        const img = sdkResult.images[i];
        const buffer = Buffer.from(img.base64, 'base64');
        const ext = img.mimeType.includes('jpeg') ? 'jpg' : img.mimeType.includes('webp') ? 'webp' : 'png';
        const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

        const fileDoc = await AiFile.create({
            userId,
            conversationId,
            kind: 'generated_image',
            originalName: `conversa-image-${Date.now()}-${i + 1}.${ext}`,
            mimeType: img.mimeType,
            sizeBytes: buffer.length,
            sha256,
            data: buffer,
            extractedPreview: prompt.slice(0, 240)
        });

        savedImages.push({
            fileId: fileDoc._id,
            mimeType: img.mimeType,
            aspectRatio: chosenRatio,
            prompt
        });
    }

    const caption = sdkResult.textNote || `Generated image (${chosenRatio}) for: "${prompt.slice(0, 140)}"`;

    return {
        text: caption,
        generatedImages: savedImages,
        modelUsed: sdkResult.modelUsed,
        interactionId: sdkResult.interactionId || '',
        usage: sdkResult.usage
    };
}

module.exports = {
    generateImage,
    parseAspectRatio
};
