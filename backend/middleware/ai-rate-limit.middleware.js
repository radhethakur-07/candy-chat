const { createRateLimiter } = require('./rateLimiter');
const { getRateLimitConfig } = require('../config/aiConfig');

const rateCfg = getRateLimitConfig();

const conversaRateLimiter = createRateLimiter({
    windowMs: rateCfg.windowMs,
    maxRequests: rateCfg.maxRequests,
    keyPrefix: 'conversa_ai',
    message: 'You are sending AI requests too quickly. Please wait a moment and try again.'
});

const billingRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 15,
    keyPrefix: 'conversa_billing',
    message: 'Too many billing requests. Please wait a moment before trying again.'
});

module.exports = {
    conversaRateLimiter,
    billingRateLimiter
};
