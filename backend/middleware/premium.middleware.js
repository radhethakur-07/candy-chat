const { ensureSubscription } = require('../services/ai-usage.service');
const { getBillingConfig } = require('../config/aiConfig');

const ADVANCED_CAPABILITIES = new Set(['image_generation', 'document_analysis', 'web_research']);

/**
 * Ensures the user has an up-to-date Subscription document attached to the request.
 * Never trusts client-provided role or entitlement headers/body fields.
 */
async function attachSubscription(req, res, next) {
    try {
        const sub = await ensureSubscription(req.user.id);
        req.subscription = sub;
        req.isPremium = sub.role === 'premium' && sub.status === 'active' && (!sub.currentPeriodEnd || new Date(sub.currentPeriodEnd) > new Date());
        return next();
    } catch (err) {
        console.error('❌ Subscription entitlement check error:', err);
        return res.status(500).json({ message: 'Unable to verify AI subscription status.' });
    }
}

/**
 * Requires an active paid Premium subscription.
 */
async function requirePremium(req, res, next) {
    try {
        const sub = req.subscription || await ensureSubscription(req.user.id);
        const activePremium = sub.role === 'premium' && sub.status === 'active' && (!sub.currentPeriodEnd || new Date(sub.currentPeriodEnd) > new Date());
        if (!activePremium) {
            return res.status(403).json({
                code: 'PREMIUM_REQUIRED',
                message: 'Conversa Pro subscription is required for this feature. Upgrade to unlock full access.'
            });
        }
        req.subscription = sub;
        req.isPremium = true;
        return next();
    } catch (err) {
        console.error('❌ Premium verification error:', err);
        return res.status(500).json({ message: 'Unable to verify subscription.' });
    }
}

/**
 * Helper used after intent detection to enforce optional premium-only gates for heavy tools
 * when CONVERSA_REQUIRE_PREMIUM_TOOLS=true.
 */
function assertCapabilityEntitlement(subscription, capability) {
    const billingCfg = getBillingConfig();
    const isPremium =
        subscription?.role === 'premium' &&
        subscription?.status === 'active' &&
        (!subscription?.currentPeriodEnd || new Date(subscription.currentPeriodEnd) > new Date());

    if (billingCfg.requirePremiumForAdvancedTools && ADVANCED_CAPABILITIES.has(capability) && !isPremium) {
        const err = new Error(
            'This capability requires an active Conversa Pro subscription. Upgrade to unlock Image Generation, Document Analysis, and Web Research.'
        );
        err.statusCode = 403;
        err.code = 'PREMIUM_REQUIRED';
        throw err;
    }
}

module.exports = {
    attachSubscription,
    requirePremium,
    assertCapabilityEntitlement
};
