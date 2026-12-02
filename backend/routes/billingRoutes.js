const express = require('express');
const { authenticateToken } = require('../middleware/authMiddleware');
const { billingRateLimiter } = require('../middleware/ai-rate-limit.middleware');
const billingController = require('../controllers/billingController');

const router = express.Router();

// Razorpay server-to-server webhook verified strictly by X-Razorpay-Signature HMAC
router.post('/webhook', billingController.webhook);

// Authenticated user billing & subscription endpoints
router.use(authenticateToken);

router.get('/plans', billingController.getPlans);
router.post('/orders', billingRateLimiter, billingController.createOrder);
router.post('/verify', billingRateLimiter, billingController.verifyPayment);
router.post('/fail', billingController.failPayment);
router.post('/cancel', billingController.cancelSubscription);
router.get('/history', billingController.getHistory);

module.exports = router;
