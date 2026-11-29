const express = require('express');
const Group = require('../models/Group');
const Message = require('../models/Message');
const { authenticateToken } = require('../middleware/authMiddleware');

const router = express.Router();
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

router.use(authenticateToken);

// 1. List groups the current user belongs to
router.get('/', async (req, res) => {
    try {
        const groups = await Group.find({ members: req.user.id })
            .populate('members', 'email name avatar')
            .populate('creator', 'email name avatar')
            .sort({ updatedAt: -1 });
        return res.status(200).json(groups);
    } catch (err) {
        console.error('Fetch groups error:', err);
        return res.status(500).json({ message: 'Failed to load group chats.' });
    }
});

// 2. Create a new group chat with selected friends
router.post('/', async (req, res) => {
    try {
        const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const rawDesc = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 200) : '';
        const rawMembers = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];

        if (!rawName || rawName.length > 60) {
            return res.status(400).json({ message: 'Please provide a group name (1-60 characters).' });
        }

        const myFriends = new Set(req.user.friends || []);
        const selectedFriendIds = [];
        for (const id of rawMembers) {
            const cleanId = String(id || '').trim();
            if (OBJECT_ID_PATTERN.test(cleanId) && myFriends.has(cleanId) && cleanId !== req.user.id) {
                if (!selectedFriendIds.includes(cleanId)) {
                    selectedFriendIds.push(cleanId);
                }
            }
        }

        if (selectedFriendIds.length === 0) {
            return res.status(400).json({ message: 'Select at least one friend to create a group chat.' });
        }

        const members = [req.user.id, ...selectedFriendIds];
        const group = await Group.create({
            name: rawName,
            description: rawDesc,
            creator: req.user.id,
            members
        });

        const populated = await Group.findById(group._id)
            .populate('members', 'email name avatar')
            .populate('creator', 'email name avatar');

        const io = req.app.get('io');
        if (io) {
            for (const memberId of members) {
                io.to(`user:${memberId}`).emit('group_created', populated);
            }
        }

        return res.status(201).json(populated);
    } catch (err) {
        console.error('Create group error:', err);
        return res.status(500).json({ message: 'Failed to create group chat.' });
    }
});

// 3. Add friends to an existing group chat
router.post('/:groupId/members', async (req, res) => {
    try {
        const { groupId } = req.params;
        if (!OBJECT_ID_PATTERN.test(groupId)) {
            return res.status(400).json({ message: 'Invalid group ID.' });
        }

        const group = await Group.findOne({ _id: groupId, members: req.user.id });
        if (!group) {
            return res.status(404).json({ message: 'Group not found or access denied.' });
        }

        const rawMembers = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
        const myFriends = new Set(req.user.friends || []);
        const currentMemberSet = new Set(group.members.map((m) => m.toString()));

        let addedCount = 0;
        for (const id of rawMembers) {
            const cleanId = String(id || '').trim();
            if (OBJECT_ID_PATTERN.test(cleanId) && myFriends.has(cleanId) && !currentMemberSet.has(cleanId)) {
                group.members.push(cleanId);
                currentMemberSet.add(cleanId);
                addedCount += 1;
            }
        }

        if (addedCount === 0) {
            return res.status(400).json({ message: 'Select at least one friend who is not already in this group.' });
        }

        await group.save();
        const populated = await Group.findById(group._id)
            .populate('members', 'email name avatar')
            .populate('creator', 'email name avatar');

        const io = req.app.get('io');
        if (io) {
            for (const memberId of currentMemberSet) {
                io.to(`user:${memberId}`).emit('group_updated', populated);
            }
        }

        return res.status(200).json(populated);
    } catch (err) {
        console.error('Add group members error:', err);
        return res.status(500).json({ message: 'Failed to add members.' });
    }
});

// 4. Leave a group chat
router.post('/:groupId/leave', async (req, res) => {
    try {
        const { groupId } = req.params;
        if (!OBJECT_ID_PATTERN.test(groupId)) {
            return res.status(400).json({ message: 'Invalid group ID.' });
        }

        const group = await Group.findOne({ _id: groupId, members: req.user.id });
        if (!group) {
            return res.status(404).json({ message: 'Group not found.' });
        }

        group.members = group.members.filter((m) => m.toString() !== req.user.id);
        const io = req.app.get('io');

        if (group.members.length === 0) {
            await Group.deleteOne({ _id: group._id });
            await Message.deleteMany({ chatId: `group_${group._id}` });
            if (io) io.to(`user:${req.user.id}`).emit('group_removed', group._id.toString());
            return res.status(200).json({ message: 'Left and removed empty group.' });
        }

        if (group.creator.toString() === req.user.id) {
            group.creator = group.members[0];
        }
        await group.save();

        const populated = await Group.findById(group._id)
            .populate('members', 'email name avatar')
            .populate('creator', 'email name avatar');

        if (io) {
            io.to(`user:${req.user.id}`).emit('group_removed', group._id.toString());
            for (const member of group.members) {
                io.to(`user:${member.toString()}`).emit('group_updated', populated);
            }
        }

        return res.status(200).json({ message: 'Left group successfully.' });
    } catch (err) {
        console.error('Leave group error:', err);
        return res.status(500).json({ message: 'Failed to leave group.' });
    }
});

module.exports = router;
