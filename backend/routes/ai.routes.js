const express = require('express');
const { authenticateToken } = require('../middleware/authMiddleware');
const { attachSubscription } = require('../middleware/premium.middleware');
const { conversaRateLimiter } = require('../middleware/ai-rate-limit.middleware');
const conversaController = require('../controllers/ai.controller');

const router = express.Router();

router.use(authenticateToken);
router.use(attachSubscription);

router.get('/status', conversaController.getStatus);
router.get('/conversations', conversaController.listConversations);
router.post('/conversations', conversaController.createConversation);
router.get('/conversations/:conversationId', conversaController.getConversation);
router.put('/conversations/:conversationId', conversaController.renameConversation);
router.delete('/conversations/:conversationId', conversaController.deleteConversation);

router.post('/files', conversaRateLimiter, conversaController.uploadFile);
router.get('/files/:fileId', conversaController.serveFile);

router.post('/messages', conversaRateLimiter, conversaController.sendMessage);
router.post('/conversations/:conversationId/messages/:messageId/regenerate', conversaRateLimiter, conversaController.regenerateMessage);
router.post('/messages/:messageId/feedback', conversaController.submitFeedback);

module.exports = router;
