const User = require('../models/User');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');

if (!process.env.BREVO_API_KEY && !(process.env.EMAIL_USER && process.env.EMAIL_PASS)) {
    console.warn('⚠️ Neither BREVO_API_KEY nor EMAIL_USER/EMAIL_PASS is configured. OTP emails will fail.');
} else {
    console.log('✅ Email transport configured for OTP delivery.');
}

function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function buildOtpHtml(otp) {
    return `
        <div style="font-family: Inter, Arial, sans-serif; padding: 24px; text-align: center; background: #F6F9FC; color: #293B4C;">
            <div style="max-width: 440px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E4EAF0; border-radius: 16px; padding: 28px;">
                <h2 style="color: #354B5D; margin: 0 0 8px;">Welcome to Candy Chat</h2>
                <p style="color: #788A99; font-size: 14px; margin: 0 0 20px;">Your security verification code (OTP) is:</p>
                <div style="background: #DCE9F3; color: #354B5D; font-size: 28px; font-weight: 700; padding: 14px 24px; letter-spacing: 6px; border-radius: 12px; display: inline-block;">
                    ${otp}
                </div>
                <p style="color: #788A99; font-size: 12px; margin-top: 20px;">This code is valid for 10 minutes. If you did not request this, you can safely ignore this email.</p>
            </div>
        </div>
    `;
}

async function sendOtpEmail(email, otp) {
    const htmlContent = buildOtpHtml(otp);
    const subject = 'Your Candy Chat Verification Code (OTP)';

    if (process.env.BREVO_API_KEY) {
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                accept: 'application/json',
                'api-key': process.env.BREVO_API_KEY,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: 'Candy Chat', email: process.env.EMAIL_USER || 'harikrdbg121@gmail.com' },
                to: [{ email }],
                subject,
                htmlContent
            })
        });

        const responseText = await response.text();
        if (!response.ok) {
            let errData;
            try { errData = JSON.parse(responseText); } catch { errData = responseText; }
            throw new Error(`Brevo HTTP ${response.status}: ${typeof errData === 'object' ? JSON.stringify(errData) : errData}`);
        }
        return;
    }

    if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            }
        });
        await transporter.sendMail({
            from: `"Candy Chat" <${process.env.EMAIL_USER}>`,
            to: email,
            subject,
            html: htmlContent
        });
        return;
    }

    throw new Error('Email provider is not configured on the server.');
}

// 1. Signup & OTP dispatch
exports.signup = async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ message: 'Please provide a valid email address.' });
    }
    if (password.length < 6) {
        return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    try {
        let user = await User.findOne({ email });
        if (user && user.isVerified) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const otpExpires = new Date(Date.now() + 10 * 60 * 1000);
        const isNewUser = !user;

        if (isNewUser) {
            user = new User({
                email,
                password: hashedPassword,
                name: displayName || email.split('@')[0] || 'Agent',
                otp,
                otpExpires
            });
        } else {
            user.password = hashedPassword;
            if (displayName) user.name = displayName;
            user.otp = otp;
            user.otpExpires = otpExpires;
        }

        await user.save();

        try {
            await sendOtpEmail(email, otp);
            return res.status(200).json({ message: 'OTP sent to your email. Please check your inbox.' });
        } catch (apiError) {
            console.error('❌ Email Delivery Error:', apiError.message);
            if (isNewUser) {
                await User.deleteOne({ email });
            }
            return res.status(500).json({
                message: 'Failed to send OTP email. Please try again in a moment.'
            });
        }
    } catch (error) {
        console.error('❌ Signup Error:', error);
        return res.status(500).json({ message: 'Server error during signup.' });
    }
};

// 2. OTP Verification
exports.verifyOTP = async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email);
        const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : String(req.body?.otp || '').trim();

        if (!email || !otp) {
            return res.status(400).json({ message: 'Email and verification code are required.' });
        }

        const user = await User.findOne({ email });
        if (!user) {
            return res.status(400).json({ message: 'User not found.' });
        }

        if (user.otpExpires && Date.now() > new Date(user.otpExpires).getTime()) {
            return res.status(400).json({ message: 'OTP has expired. Please sign up again to get a new one.' });
        }

        if (!user.otp || String(user.otp) !== otp) {
            return res.status(400).json({ message: 'Invalid OTP. Please check your email and try again.' });
        }

        user.isVerified = true;
        user.otp = undefined;
        user.otpExpires = undefined;
        await user.save();

        return res.status(200).json({ message: 'Email verified successfully!' });
    } catch (error) {
        console.error('❌ OTP Verify Error:', error);
        return res.status(500).json({ message: 'Server error during verification' });
    }
};

// 3. Login
exports.login = async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required.' });
    }

    try {
        const user = await User.findOne({ email });
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });

        if (!user.isVerified) {
            return res.status(400).json({ message: 'Please verify your email first' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: 'Invalid credentials' });

        const token = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '7d' });
        return res.status(200).json({
            token,
            message: 'Logged in successfully',
            user: {
                _id: user._id,
                email: user.email,
                name: user.name,
                avatar: user.avatar
            }
        });
    } catch (error) {
        console.error('❌ Login Error:', error);
        return res.status(500).json({ message: 'Server error' });
    }
};

// 4. Current Authenticated User
exports.getMe = async (req, res) => {
    return res.status(200).json({ user: req.user });
};
