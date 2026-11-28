/**
 * Creates a lightweight sliding-window in-memory rate limiter for Express routes.
 * @param {{ windowMs: number, maxRequests: number, keyPrefix?: string, message?: string }} options
 */
function createRateLimiter({
    windowMs = 60 * 1000,
    maxRequests = 20,
    keyPrefix = 'rl',
    message = 'Too many requests. Please wait a moment and try again.'
} = {}) {
    const buckets = new Map();

    // Periodic cleanup prevents unbounded memory growth on long-lived servers
    const cleanupInterval = setInterval(() => {
        const cutoff = Date.now() - windowMs;
        for (const [key, timestamps] of buckets.entries()) {
            const active = timestamps.filter((ts) => ts > cutoff);
            if (active.length === 0) {
                buckets.delete(key);
            } else {
                buckets.set(key, active);
            }
        }
    }, Math.max(windowMs, 60 * 1000));

    if (typeof cleanupInterval.unref === 'function') {
        cleanupInterval.unref();
    }

    return function rateLimitMiddleware(req, res, next) {
        const now = Date.now();
        const cutoff = now - windowMs;
        const identity = req.user?.id || req.ip || req.socket?.remoteAddress || 'anon';
        const bucketKey = `${keyPrefix}:${identity}`;

        const timestamps = (buckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
        if (timestamps.length >= maxRequests) {
            const oldest = timestamps[0] || now;
            const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
            res.setHeader('Retry-After', String(retryAfterSeconds));
            res.setHeader('X-RateLimit-Limit', String(maxRequests));
            res.setHeader('X-RateLimit-Remaining', '0');
            return res.status(429).json({
                message,
                retryAfterSeconds
            });
        }

        timestamps.push(now);
        buckets.set(bucketKey, timestamps);
        res.setHeader('X-RateLimit-Limit', String(maxRequests));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - timestamps.length)));
        return next();
    };
}

module.exports = { createRateLimiter };
