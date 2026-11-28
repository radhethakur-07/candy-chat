const express = require('express');
const { signup, verifyOTP, login, getMe } = require('../controllers/authController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

const authRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 15,
    keyPrefix: 'auth',
    message: 'Too many authentication attempts. Please wait a minute and try again.'
});

router.post('/signup', authRateLimiter, signup);
router.post('/verify-otp', authRateLimiter, verifyOTP);
router.post('/login', authRateLimiter, login);
router.get('/me', authenticateToken, getMe);

module.exports = router;
