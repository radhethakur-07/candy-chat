const express = require('express');
const { authenticateToken, authorizeChatAccess } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');
const {
    getAiStatus,
    translateMessage,
    summarizeConversation,
    generateSmartReply
} = require('../controllers/aiController');

const router = express.Router();

const aiRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 25,
    keyPrefix: 'ai',
    message: 'AI rate limit reached. Please wait a few seconds before trying again.'
});

router.use(authenticateToken);

router.get('/status', getAiStatus);
router.post('/translate', aiRateLimiter, authorizeChatAccess, translateMessage);
router.post('/summarize', aiRateLimiter, authorizeChatAccess, summarizeConversation);
router.post('/smart-reply', aiRateLimiter, authorizeChatAccess, generateSmartReply);

module.exports = router;
