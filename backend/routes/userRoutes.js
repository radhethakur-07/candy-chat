const express = require('express');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/authMiddleware');

const router = express.Router();

// Protect all user profile & friend routes
router.use(authenticateToken);

// 1. Fetch own profile, friends, and incoming friend requests
router.get('/:email', async (req, res) => {
    try {
        const requestedEmail = String(req.params.email || '').trim().toLowerCase();
        if (requestedEmail !== req.user.email.toLowerCase()) {
            return res.status(403).json({ message: 'You can only access your own profile details.' });
        }

        const user = await User.findOne({ email: requestedEmail })
            .select('-password -otp -otpExpires')
            .populate('friends', 'email name avatar')
            .populate('friendRequests', 'email name avatar');

        if (!user) return res.status(404).json({ message: 'User not found' });
        return res.json(user);
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server Error' });
    }
});

// 2. Send Friend Request by email
router.post('/request', async (req, res) => {
    const myEmail = (req.body?.myEmail || req.user.email || '').trim().toLowerCase();
    const targetEmail = (req.body?.targetEmail || '').trim().toLowerCase();

    if (myEmail !== req.user.email.toLowerCase()) {
        return res.status(403).json({ message: 'Unauthorized sender identity.' });
    }
    if (!targetEmail) {
        return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    try {
        const myUser = await User.findOne({ email: myEmail });
        const targetUser = await User.findOne({ email: targetEmail });

        if (!myUser) return res.status(404).json({ message: 'Your account was not found.' });
        if (!targetUser || !targetUser.isVerified) return res.status(404).json({ message: 'User not found!' });
        if (targetUser.email === myEmail) return res.status(400).json({ message: 'You cannot add yourself!' });

        const alreadyFriend = targetUser.friends.some((id) => id.toString() === myUser._id.toString());
        if (alreadyFriend) {
            return res.status(400).json({ message: 'You are already connected with this user.' });
        }

        const alreadyRequested = targetUser.friendRequests.some((id) => id.toString() === myUser._id.toString());
        if (alreadyRequested) {
            return res.status(200).json({ message: 'Friend request already sent.' });
        }

        targetUser.friendRequests.push(myUser._id);
        await targetUser.save();

        const io = req.app.get('io');
        if (io) {
            io.to(`user:${targetUser._id.toString()}`).emit('friend_request_received', {
                _id: myUser._id,
                email: myUser.email,
                name: myUser.name,
                avatar: myUser.avatar
            });
        }

        return res.json({ message: 'Friend request sent!' });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server Error' });
    }
});

// 3. Accept Friend Request
router.post('/accept', async (req, res) => {
    const myEmail = (req.body?.myEmail || req.user.email || '').trim().toLowerCase();
    const requesterEmail = (req.body?.requesterEmail || '').trim().toLowerCase();

    if (myEmail !== req.user.email.toLowerCase()) {
        return res.status(403).json({ message: 'Unauthorized account action.' });
    }
    if (!requesterEmail) {
        return res.status(400).json({ message: 'Requester email is required.' });
    }

    try {
        const me = await User.findOne({ email: myEmail });
        const requester = await User.findOne({ email: requesterEmail });

        if (!me || !requester) {
            return res.status(404).json({ message: 'User not found.' });
        }

        if (!me.friends.some((id) => id.toString() === requester._id.toString())) {
            me.friends.push(requester._id);
        }
        if (!requester.friends.some((id) => id.toString() === me._id.toString())) {
            requester.friends.push(me._id);
        }

        me.friendRequests = me.friendRequests.filter((id) => id.toString() !== requester._id.toString());

        await me.save();
        await requester.save();

        const io = req.app.get('io');
        if (io) {
            io.to(`user:${requester._id.toString()}`).emit('friend_request_accepted', {
                _id: me._id,
                email: me.email,
                name: me.name,
                avatar: me.avatar
            });
        }

        return res.json({ message: 'Friend added successfully!' });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server Error' });
    }
});

// 4. Decline Friend Request
router.post('/decline', async (req, res) => {
    const myEmail = (req.body?.myEmail || req.user.email || '').trim().toLowerCase();
    const requesterEmail = (req.body?.requesterEmail || '').trim().toLowerCase();

    if (myEmail !== req.user.email.toLowerCase()) {
        return res.status(403).json({ message: 'Unauthorized account action.' });
    }

    try {
        const me = await User.findOne({ email: myEmail });
        const requester = await User.findOne({ email: requesterEmail });
        if (!me) return res.status(404).json({ message: 'User not found.' });

        if (requester) {
            me.friendRequests = me.friendRequests.filter((id) => id.toString() !== requester._id.toString());
            await me.save();
        }
        return res.json({ message: 'Friend request declined.' });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server Error' });
    }
});

// 5. Update Profile (Name & Avatar, including avatar deletion)
router.put('/update', async (req, res) => {
    const email = (req.body?.email || req.user.email || '').trim().toLowerCase();
    const { name, avatar, removeAvatar } = req.body || {};

    if (email !== req.user.email.toLowerCase()) {
        return res.status(403).json({ message: 'You can only update your own profile.' });
    }

    try {
        const user = await User.findOne({ email }).select('-password -otp -otpExpires');
        if (!user) return res.status(404).json({ message: 'User not found' });

        if (typeof name === 'string') {
            const cleanName = name.trim().slice(0, 60);
            if (cleanName) user.name = cleanName;
        }
        if (removeAvatar === true || avatar === null || avatar === '') {
            user.avatar = '';
        } else if (typeof avatar === 'string') {
            if (avatar.length > 500000) {
                return res.status(400).json({ message: 'Avatar image is too large.' });
            }
            user.avatar = avatar;
        }

        await user.save();
        return res.json({ message: 'Profile updated in DB!', user });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
