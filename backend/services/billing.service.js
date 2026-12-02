const crypto = require('node:crypto');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const { getBillingConfig } = require('../config/aiConfig');
const { ensureSubscription, getUsageSummary } = require('./ai-usage.service');

class BillingError extends Error {
    constructor(message, statusCode = 400, code = 'BILLING_ERROR') {
        super(message);
        this.name = 'BillingError';
        this.statusCode = statusCode;
        this.code = code;
    }
}

function timingSafeHexEquals(aHex, bHex) {
    if (!aHex || !bHex || typeof aHex !== 'string' || typeof bHex !== 'string') return false;
    const cleanA = aHex.trim().toLowerCase();
    const cleanB = bHex.trim().toLowerCase();
    if (!/^[a-f0-9]+$/.test(cleanA) || !/^[a-f0-9]+$/.test(cleanB) || cleanA.length !== cleanB.length) {
        return false;
    }
    return crypto.timingSafeEqual(Buffer.from(cleanA, 'hex'), Buffer.from(cleanB, 'hex'));
}

function verifyHmacSignature(payloadString, providedSignature, secret) {
    if (!secret || !providedSignature || typeof payloadString !== 'string') return false;
    const expected = crypto.createHmac('sha256', secret).update(payloadString, 'utf8').digest('hex');
    return timingSafeHexEquals(expected, providedSignature);
}

function getRazorpayAuthHeader(billingCfg) {
    if (!billingCfg.razorpayKeyId || !billingCfg.razorpayKeySecret) {
        throw new BillingError(
            'Razorpay is not configured on the server. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env.',
            503,
            'RAZORPAY_NOT_CONFIGURED'
        );
    }
    const token = Buffer.from(`${billingCfg.razorpayKeyId}:${billingCfg.razorpayKeySecret}`, 'utf8').toString('base64');
    return `Basic ${token}`;
}

async function activatePremiumForUser({ userId, planId, razorpaySubscriptionId = '' }) {
    const billingCfg = getBillingConfig();
    const plan = billingCfg.plans[planId] || billingCfg.plans.pro_monthly;
    const now = new Date();
    const periodEnd = new Date(now.getTime() + plan.intervalDays * 24 * 60 * 60 * 1000);

    const existing = await ensureSubscription(userId);
    const carryCredits = existing.role === 'premium' && existing.status === 'active'
        ? Math.max(0, existing.creditsRemaining)
        : 0;
    const nextCredits = carryCredits + plan.monthlyCredits;

    const sub = await Subscription.findOneAndUpdate(
        { userId },
        {
            $set: {
                planId: plan.id,
                role: 'premium',
                status: 'active',
                cancelAtPeriodEnd: false,
                cancelledAt: null,
                currentPeriodStart: now,
                currentPeriodEnd: periodEnd,
                creditsTotal: nextCredits,
                creditsRemaining: nextCredits,
                ...(razorpaySubscriptionId ? { razorpaySubscriptionId } : {})
            }
        },
        { new: true, upsert: true }
    );

    await User.updateOne({ _id: userId }, { $set: { role: 'premium' } });
    return sub;
}

async function getPlansAndEntitlement(userId) {
    const billingCfg = getBillingConfig();
    const usage = await getUsageSummary(userId);
    const payments = await Payment.find({ userId })
        .sort({ createdAt: -1 })
        .limit(20)
        .select('-razorpaySignature -metadata')
        .lean();

    return {
        razorpayConfigured: Boolean(billingCfg.razorpayKeyId && billingCfg.razorpayKeySecret),
        razorpayKeyId: billingCfg.razorpayKeyId || null,
        requirePremiumForAdvancedTools: billingCfg.requirePremiumForAdvancedTools,
        plans: Object.values(billingCfg.plans).map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            pricePaise: p.pricePaise,
            currency: p.currency,
            monthlyCredits: p.monthlyCredits,
            intervalDays: p.intervalDays,
            features: p.features
        })),
        subscription: usage,
        payments
    };
}

async function createOrder({ userId, planId = 'pro_monthly', userEmail = '', userName = '' }) {
    const billingCfg = getBillingConfig();
    const plan = billingCfg.plans[planId];
    if (!plan || plan.pricePaise <= 0) {
        throw new BillingError('Please select a valid paid subscription plan.', 400, 'INVALID_PLAN');
    }

    const authHeader = getRazorpayAuthHeader(billingCfg);
    const receipt = `conversa_${String(userId).slice(-8)}_${Date.now()}`;

    const rpResponse = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            amount: plan.pricePaise,
            currency: plan.currency,
            receipt,
            notes: {
                userId: String(userId),
                planId: plan.id,
                email: userEmail
            }
        })
    });

    const rpData = await rpResponse.json().catch(() => null);
    if (!rpResponse.ok || !rpData?.id) {
        const msg = rpData?.error?.description || rpData?.error?.reason || 'Unable to create Razorpay order.';
        console.error('❌ Razorpay createOrder error:', rpResponse.status, msg);
        throw new BillingError(msg, 502, 'RAZORPAY_ORDER_FAILED');
    }

    const sub = await ensureSubscription(userId);
    const paymentDoc = await Payment.create({
        userId,
        subscriptionId: sub._id,
        planId: plan.id,
        provider: 'razorpay',
        razorpayOrderId: rpData.id,
        amountPaise: plan.pricePaise,
        currency: plan.currency,
        status: 'created',
        metadata: { receipt }
    });

    return {
        orderId: rpData.id,
        amountPaise: plan.pricePaise,
        currency: plan.currency,
        razorpayKeyId: billingCfg.razorpayKeyId,
        plan: {
            id: plan.id,
            name: plan.name,
            description: plan.description,
            monthlyCredits: plan.monthlyCredits
        },
        prefill: {
            name: userName,
            email: userEmail
        },
        paymentRecordId: paymentDoc._id
    };
}

async function verifyOrderPayment({
    userId,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature
}) {
    const cleanOrderId = String(razorpayOrderId || '').trim();
    const cleanPaymentId = String(razorpayPaymentId || '').trim();
    const cleanSig = String(razorpaySignature || '').trim();

    if (!cleanOrderId || !cleanPaymentId || !cleanSig) {
        throw new BillingError('Missing Razorpay order, payment ID, or signature.', 400, 'MISSING_PAYMENT_FIELDS');
    }

    const billingCfg = getBillingConfig();
    if (!billingCfg.razorpayKeySecret) {
        throw new BillingError('Razorpay secret is not configured on the server.', 503, 'RAZORPAY_NOT_CONFIGURED');
    }

    const paymentDoc = await Payment.findOne({ razorpayOrderId: cleanOrderId, userId });
    if (!paymentDoc) {
        throw new BillingError('Payment order not found for your account.', 404, 'ORDER_NOT_FOUND');
    }

    const isValidSig = verifyHmacSignature(
        `${cleanOrderId}|${cleanPaymentId}`,
        cleanSig,
        billingCfg.razorpayKeySecret
    );
    if (!isValidSig) {
        await Payment.updateOne(
            { _id: paymentDoc._id, status: { $ne: 'captured' } },
            { $set: { status: 'failed', failureReason: 'Signature verification failed' } }
        );
        throw new BillingError('Payment signature verification failed.', 400, 'INVALID_PAYMENT_SIGNATURE');
    }

    // Idempotent check: already captured with this payment ID
    if (paymentDoc.status === 'captured' && paymentDoc.razorpayPaymentId === cleanPaymentId) {
        return {
            verified: true,
            alreadyProcessed: true,
            paymentId: cleanPaymentId,
            subscription: await getUsageSummary(userId)
        };
    }

    const updatedPayment = await Payment.findOneAndUpdate(
        { _id: paymentDoc._id, status: { $ne: 'captured' } },
        {
            $set: {
                razorpayPaymentId: cleanPaymentId,
                razorpaySignature: cleanSig,
                status: 'captured',
                verifiedAt: new Date(),
                failureReason: ''
            }
        },
        { new: true }
    );

    if (!updatedPayment) {
        return {
            verified: true,
            alreadyProcessed: true,
            paymentId: cleanPaymentId,
            subscription: await getUsageSummary(userId)
        };
    }

    await activatePremiumForUser({ userId, planId: updatedPayment.planId });
    return {
        verified: true,
        alreadyProcessed: false,
        paymentId: cleanPaymentId,
        subscription: await getUsageSummary(userId)
    };
}

async function recordPaymentFailure({ userId, razorpayOrderId, reason = 'Payment failed or cancelled' }) {
    const cleanOrderId = String(razorpayOrderId || '').trim();
    if (!cleanOrderId) {
        throw new BillingError('Order ID is required.', 400, 'MISSING_ORDER_ID');
    }
    const payment = await Payment.findOneAndUpdate(
        { razorpayOrderId: cleanOrderId, userId, status: { $in: ['created', 'authorized'] } },
        {
            $set: {
                status: 'failed',
                failureReason: String(reason || 'Payment failed').slice(0, 240)
            }
        },
        { new: true }
    ).select('-razorpaySignature');

    if (!payment) {
        throw new BillingError('Order not found or already finalized.', 404, 'ORDER_NOT_FOUND');
    }
    return payment;
}

async function cancelSubscription({ userId, immediate = false }) {
    const billingCfg = getBillingConfig();
    const sub = await ensureSubscription(userId);
    if (sub.role !== 'premium') {
        throw new BillingError('You do not have an active Conversa Pro subscription to cancel.', 400, 'NO_ACTIVE_SUBSCRIPTION');
    }

    if (sub.razorpaySubscriptionId && billingCfg.razorpayKeyId && billingCfg.razorpayKeySecret) {
        try {
            const authHeader = getRazorpayAuthHeader(billingCfg);
            await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(sub.razorpaySubscriptionId)}/cancel`, {
                method: 'POST',
                headers: {
                    Authorization: authHeader,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ cancel_at_cycle_end: immediate ? 0 : 1 })
            });
        } catch (err) {
            console.warn('⚠️ Razorpay remote subscription cancel failed (updating local state):', err.message);
        }
    }

    const now = new Date();
    if (immediate) {
        const freePlan = billingCfg.plans.free;
        sub.planId = 'free';
        sub.role = 'free';
        sub.status = 'cancelled';
        sub.cancelAtPeriodEnd = false;
        sub.cancelledAt = now;
        sub.currentPeriodEnd = now;
        sub.creditsRemaining = Math.min(sub.creditsRemaining, freePlan.monthlyCredits);
        sub.creditsTotal = freePlan.monthlyCredits;
        await sub.save();
        await User.updateOne({ _id: userId }, { $set: { role: 'free' } });
    } else {
        sub.cancelAtPeriodEnd = true;
        sub.status = 'cancelled';
        sub.cancelledAt = now;
        await sub.save();
    }

    return getUsageSummary(userId);
}

async function handleWebhook({ rawBody, signature, payload }) {
    const billingCfg = getBillingConfig();
    if (!billingCfg.razorpayWebhookSecret) {
        throw new BillingError('Webhook secret is not configured on the server.', 503, 'WEBHOOK_NOT_CONFIGURED');
    }

    const bodyToVerify = typeof rawBody === 'string' && rawBody.length > 0 ? rawBody : JSON.stringify(payload || {});
    if (!verifyHmacSignature(bodyToVerify, signature, billingCfg.razorpayWebhookSecret)) {
        throw new BillingError('Invalid Razorpay webhook signature.', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    const eventType = String(payload?.event || '').trim();
    const paymentEntity = payload?.payload?.payment?.entity;
    const subscriptionEntity = payload?.payload?.subscription?.entity;

    if (eventType === 'payment.captured' && paymentEntity) {
        const orderId = paymentEntity.order_id;
        const paymentId = paymentEntity.id;
        const existing = orderId ? await Payment.findOne({ razorpayOrderId: orderId }) : null;
        if (existing && existing.status !== 'captured') {
            if (Number(paymentEntity.amount) === Number(existing.amountPaise)) {
                const updated = await Payment.findOneAndUpdate(
                    { _id: existing._id, status: { $ne: 'captured' } },
                    {
                        $set: {
                            razorpayPaymentId: paymentId,
                            status: 'captured',
                            verifiedAt: new Date(),
                            razorpayEventId: String(payload?.id || eventType)
                        }
                    },
                    { new: true }
                );
                if (updated) {
                    await activatePremiumForUser({ userId: updated.userId, planId: updated.planId });
                }
            }
        }
        return { processed: true, event: eventType };
    }

    if (eventType === 'payment.failed' && paymentEntity) {
        const orderId = paymentEntity.order_id;
        if (orderId) {
            await Payment.updateOne(
                { razorpayOrderId: orderId, status: { $ne: 'captured' } },
                {
                    $set: {
                        status: 'failed',
                        failureReason: String(paymentEntity.error_description || paymentEntity.error_reason || 'Payment failed').slice(0, 240)
                    }
                }
            );
        }
        return { processed: true, event: eventType };
    }

    if (eventType === 'subscription.charged' && subscriptionEntity) {
        const subId = subscriptionEntity.id;
        const targetUserId = subscriptionEntity.notes?.userId;
        const sub = subId
            ? await Subscription.findOne({ razorpaySubscriptionId: subId })
            : (targetUserId ? await Subscription.findOne({ userId: targetUserId }) : null);
        if (sub) {
            await activatePremiumForUser({
                userId: sub.userId,
                planId: 'pro_monthly',
                razorpaySubscriptionId: subId || sub.razorpaySubscriptionId
            });
        }
        return { processed: true, event: eventType };
    }

    if ((eventType === 'subscription.cancelled' || eventType === 'subscription.halted' || eventType === 'subscription.expired') && subscriptionEntity) {
        const subId = subscriptionEntity.id;
        const sub = subId ? await Subscription.findOne({ razorpaySubscriptionId: subId }) : null;
        if (sub) {
            if (eventType === 'subscription.cancelled') {
                sub.cancelAtPeriodEnd = true;
                sub.status = 'cancelled';
                sub.cancelledAt = new Date();
                await sub.save();
            } else {
                sub.role = 'free';
                sub.planId = 'free';
                sub.status = 'expired';
                await sub.save();
                await User.updateOne({ _id: sub.userId }, { $set: { role: 'free' } });
            }
        }
        return { processed: true, event: eventType };
    }

    if (eventType === 'refund.processed' && paymentEntity) {
        const paymentId = paymentEntity.id;
        if (paymentId) {
            const p = await Payment.findOneAndUpdate(
                { razorpayPaymentId: paymentId },
                { $set: { status: 'refunded' } },
                { new: true }
            );
            if (p) {
                await Subscription.updateOne(
                    { userId: p.userId },
                    { $set: { role: 'free', planId: 'free', status: 'cancelled' } }
                );
                await User.updateOne({ _id: p.userId }, { $set: { role: 'free' } });
            }
        }
        return { processed: true, event: eventType };
    }

    return { processed: false, event: eventType || 'ignored' };
}

async function getPaymentHistory(userId) {
    return Payment.find({ userId })
        .sort({ createdAt: -1 })
        .limit(30)
        .select('-razorpaySignature -metadata')
        .lean();
}

module.exports = {
    BillingError,
    verifyHmacSignature,
    activatePremiumForUser,
    getPlansAndEntitlement,
    createOrder,
    verifyOrderPayment,
    recordPaymentFailure,
    cancelSubscription,
    handleWebhook,
    getPaymentHistory
};
