const Subscription = require('../models/Subscription');
const AiUsage = require('../models/AiUsage');
const User = require('../models/User');
const { getBillingConfig, getCreditCosts } = require('../config/aiConfig');

function getCurrentPeriodKey(date = new Date()) {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
}

function getCreditCostForCapability(capability) {
    const costs = getCreditCosts();
    return costs[capability] ?? costs.general_chat ?? 1;
}

async function syncUserRole(userId, role) {
    await User.updateOne({ _id: userId }, { $set: { role } });
}

/**
 * Retrieves or initializes the user's Subscription record and enforces expiry transitions.
 */
async function ensureSubscription(userId) {
    const billingCfg = getBillingConfig();
    const freePlan = billingCfg.plans.free;
    const now = new Date();

    let sub = await Subscription.findOne({ userId });
    if (!sub) {
        const periodEnd = new Date(now.getTime() + freePlan.intervalDays * 24 * 60 * 60 * 1000);
        try {
            sub = await Subscription.create({
                userId,
                planId: 'free',
                role: 'free',
                status: 'active',
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
                creditsTotal: freePlan.monthlyCredits,
                creditsRemaining: freePlan.monthlyCredits,
                creditsUsed: 0
            });
            await syncUserRole(userId, 'free');
        } catch (err) {
            if (err?.code === 11000) {
                sub = await Subscription.findOne({ userId });
            } else {
                throw err;
            }
        }
    }

    // Check premium expiry and downgrade cleanly without leaving stale entitlements
    if (sub && sub.role === 'premium' && sub.currentPeriodEnd && now > new Date(sub.currentPeriodEnd)) {
        const nextPeriodEnd = new Date(now.getTime() + freePlan.intervalDays * 24 * 60 * 60 * 1000);
        sub.planId = 'free';
        sub.role = 'free';
        sub.status = sub.cancelAtPeriodEnd ? 'cancelled' : 'expired';
        sub.cancelAtPeriodEnd = false;
        sub.currentPeriodStart = now;
        sub.currentPeriodEnd = nextPeriodEnd;
        sub.creditsTotal = freePlan.monthlyCredits;
        sub.creditsRemaining = Math.min(sub.creditsRemaining, freePlan.monthlyCredits);
        await sub.save();
        await syncUserRole(userId, 'free');
    }

    return sub;
}

/**
 * Atomically reserves credits before invoking an external Gemini model so concurrent
 * requests cannot bypass balance limits. Refunds cleanly if the AI operation fails.
 */
async function reserveCredits({ userId, capability, conversationId = null }) {
    await ensureSubscription(userId);
    const cost = getCreditCostForCapability(capability);

    let updated = null;
    if (cost > 0) {
        updated = await Subscription.findOneAndUpdate(
            {
                userId,
                creditsRemaining: { $gte: cost }
            },
            {
                $inc: {
                    creditsRemaining: -cost,
                    creditsUsed: cost
                }
            },
            { new: true }
        );
    } else {
        updated = await Subscription.findOne({ userId });
    }

    if (!updated) {
        const current = await Subscription.findOne({ userId }).lean();
        const remaining = current?.creditsRemaining ?? 0;
        const err = new Error(
            `You have ${remaining} AI credits remaining, and this action requires ${cost} credits. Upgrade to Conversa Pro or wait for quota renewal.`
        );
        err.statusCode = 402;
        err.code = 'INSUFFICIENT_CREDITS';
        err.creditsRemaining = remaining;
        err.creditsRequired = cost;
        throw err;
    }

    const usageDoc = await AiUsage.create({
        userId,
        conversationId,
        capability,
        creditsCharged: cost,
        status: 'reserved',
        periodKey: getCurrentPeriodKey()
    });

    return {
        reservationId: usageDoc._id,
        creditsCharged: cost,
        creditsRemaining: updated.creditsRemaining,
        subscription: updated
    };
}

/**
 * Marks a reserved credit charge as settled and updates granular capability counters.
 */
async function settleReservation({
    reservationId,
    userId,
    messageId = null,
    modelUsed = '',
    inputTokens = 0,
    outputTokens = 0,
    totalTokens = 0,
    capability = 'general_chat'
}) {
    if (!reservationId) return null;

    const usageDoc = await AiUsage.findOneAndUpdate(
        { _id: reservationId, userId, status: 'reserved' },
        {
            $set: {
                status: 'settled',
                messageId,
                modelUsed,
                inputTokens,
                outputTokens,
                totalTokens
            }
        },
        { new: true }
    );

    if (!usageDoc) return null;

    const incCounters = {
        'usageCounters.requests': 1,
        'usageCounters.tokensUsed': totalTokens || 0
    };
    if (capability === 'image_generation') incCounters['usageCounters.imagesGenerated'] = 1;
    if (capability === 'document_analysis') incCounters['usageCounters.documentsAnalyzed'] = 1;
    if (capability === 'web_research') incCounters['usageCounters.webSearches'] = 1;

    const sub = await Subscription.findOneAndUpdate(
        { userId },
        { $inc: incCounters },
        { new: true }
    );

    return { usageDoc, subscription: sub };
}

/**
 * Atomically refunds credits if the AI call failed or was aborted before producing a response.
 */
async function refundReservation({ reservationId, userId }) {
    if (!reservationId) return null;

    const refundedUsage = await AiUsage.findOneAndUpdate(
        { _id: reservationId, userId, status: 'reserved' },
        { $set: { status: 'refunded' } },
        { new: true }
    );

    if (!refundedUsage) return null;

    let sub = null;
    if (refundedUsage.creditsCharged > 0) {
        sub = await Subscription.findOneAndUpdate(
            { userId },
            {
                $inc: {
                    creditsRemaining: refundedUsage.creditsCharged,
                    creditsUsed: -refundedUsage.creditsCharged
                }
            },
            { new: true }
        );
    } else {
        sub = await Subscription.findOne({ userId });
    }

    return { refundedUsage, subscription: sub };
}

async function getUsageSummary(userId) {
    const sub = await ensureSubscription(userId);
    const periodKey = getCurrentPeriodKey();

    const breakdownRows = await AiUsage.aggregate([
        { $match: { userId: sub.userId, periodKey, status: 'settled' } },
        {
            $group: {
                _id: '$capability',
                requests: { $sum: 1 },
                credits: { $sum: '$creditsCharged' },
                tokens: { $sum: '$totalTokens' }
            }
        }
    ]);

    const breakdown = {};
    for (const row of breakdownRows) {
        breakdown[row._id] = {
            requests: row.requests,
            credits: row.credits,
            tokens: row.tokens
        };
    }

    return {
        planId: sub.planId,
        role: sub.role,
        status: sub.status,
        cancelAtPeriodEnd: Boolean(sub.cancelAtPeriodEnd),
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        creditsTotal: sub.creditsTotal,
        creditsRemaining: sub.creditsRemaining,
        creditsUsed: sub.creditsUsed,
        usageCounters: sub.usageCounters,
        periodBreakdown: breakdown,
        creditCosts: getCreditCosts()
    };
}

module.exports = {
    getCurrentPeriodKey,
    getCreditCostForCapability,
    ensureSubscription,
    reserveCredits,
    settleReservation,
    refundReservation,
    getUsageSummary
};
