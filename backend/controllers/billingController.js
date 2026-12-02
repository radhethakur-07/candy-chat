const billingService = require('../services/billing.service');

function handleBillingError(res, error) {
    if (error instanceof billingService.BillingError) {
        return res.status(error.statusCode).json({
            code: error.code,
            message: error.message
        });
    }
    console.error('❌ Billing Controller Error:', error);
    return res.status(500).json({ message: 'Unable to complete billing operation right now.' });
}

exports.getPlans = async (req, res) => {
    try {
        const data = await billingService.getPlansAndEntitlement(req.user.id);
        return res.status(200).json(data);
    } catch (error) {
        return handleBillingError(res, error);
    }
};

exports.createOrder = async (req, res) => {
    try {
        const planId = String(req.body?.planId || 'pro_monthly').trim();
        const order = await billingService.createOrder({
            userId: req.user.id,
            planId,
            userEmail: req.user.email,
            userName: req.user.name
        });
        return res.status(201).json(order);
    } catch (error) {
        return handleBillingError(res, error);
    }
};

exports.verifyPayment = async (req, res) => {
    try {
        const result = await billingService.verifyOrderPayment({
            userId: req.user.id,
            razorpayOrderId: req.body?.razorpay_order_id || req.body?.razorpayOrderId,
            razorpayPaymentId: req.body?.razorpay_payment_id || req.body?.razorpayPaymentId,
            razorpaySignature: req.body?.razorpay_signature || req.body?.razorpaySignature
        });
        return res.status(200).json(result);
    } catch (error) {
        return handleBillingError(res, error);
    }
};

exports.failPayment = async (req, res) => {
    try {
        const payment = await billingService.recordPaymentFailure({
            userId: req.user.id,
            razorpayOrderId: req.body?.razorpay_order_id || req.body?.razorpayOrderId,
            reason: req.body?.reason
        });
        return res.status(200).json({ recorded: true, payment });
    } catch (error) {
        return handleBillingError(res, error);
    }
};

exports.cancelSubscription = async (req, res) => {
    try {
        const immediate = Boolean(req.body?.immediate);
        const subscription = await billingService.cancelSubscription({
            userId: req.user.id,
            immediate
        });
        return res.status(200).json({ cancelled: true, subscription });
    } catch (error) {
        return handleBillingError(res, error);
    }
};

exports.getHistory = async (req, res) => {
    try {
        const payments = await billingService.getPaymentHistory(req.user.id);
        return res.status(200).json({ payments });
    } catch (error) {
        return handleBillingError(res, error);
    }
};

exports.webhook = async (req, res) => {
    try {
        const signature = req.headers['x-razorpay-signature'] || '';
        const result = await billingService.handleWebhook({
            rawBody: req.rawBody,
            signature,
            payload: req.body
        });
        return res.status(200).json(result);
    } catch (error) {
        return handleBillingError(res, error);
    }
};
