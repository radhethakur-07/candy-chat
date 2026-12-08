const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Group = require('../models/Group');

const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;

/**
 * Verifies a JWT token and returns the active verified user record (without secrets).
 * @param {string} token
 * @returns {Promise<{id: string, email: string, name: string, avatar: string, friends: string[]} | null>}
 */
async function resolveUserFromToken(token) {
    if (!token || typeof token !== 'string') return null;
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!decoded || decoded.kind === 'temporary_room_session' || !decoded.id) return null;

    const user = await User.findById(decoded.id).select('_id email name avatar isVerified friends');
    if (!user || !user.isVerified) return null;

    return {
        id: user._id.toString(),
        email: user.email,
        name: user.name || 'Agent',
        avatar: user.avatar || '',
        friends: (user.friends || []).map((f) => f.toString())
    };
}

/**
 * Checks whether an authenticated user is authorized to access a given chatId.
 * - 'global': accessible to every authenticated user.
 * - '<idA>_<idB>': accessible only if userId matches one of the two participants.
 * - 'group_<groupId>': accessible only if userId is a member of that group.
 * @param {string} userId
 * @param {string} chatId
 * @returns {Promise<boolean>}
 */
async function canAccessChat(userId, chatId) {
    if (!userId || !chatId || typeof chatId !== 'string') return false;
    const normalized = chatId.trim();
    if (normalized === 'global') return true;

    if (normalized.startsWith('group_')) {
        const groupId = normalized.slice(6);
        if (!OBJECT_ID_PATTERN.test(groupId)) return false;
        const membership = await Group.exists({ _id: groupId, members: userId });
        return Boolean(membership);
    }

    const parts = normalized.split('_');
    if (parts.length !== 2) return false;
    if (!OBJECT_ID_PATTERN.test(parts[0]) || !OBJECT_ID_PATTERN.test(parts[1])) {
        return false;
    }
    return parts[0] === userId || parts[1] === userId;
}

/**
 * Express middleware requiring a valid Bearer JWT.
 */
async function authenticateToken(req, res, next) {
    try {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ message: 'Authentication required. Please log in.' });
        }
        const token = authHeader.slice(7).trim();
        const user = await resolveUserFromToken(token);
        if (!user) {
            return res.status(401).json({ message: 'Invalid or expired session. Please log in again.' });
        }
        req.user = user;
        return next();
    } catch (error) {
        return res.status(401).json({ message: 'Invalid or expired session. Please log in again.' });
    }
}

/**
 * Express middleware checking access to req.params.chatId or req.body.chatId.
 */
async function authorizeChatAccess(req, res, next) {
    try {
        const chatId = req.params.chatId || req.body?.chatId;
        if (!chatId || typeof chatId !== 'string') {
            return res.status(400).json({ message: 'A valid chatId is required.' });
        }
        const allowed = await canAccessChat(req.user?.id, chatId);
        if (!allowed) {
            return res.status(403).json({ message: 'Access denied: you are not a participant in this conversation.' });
        }
        return next();
    } catch {
        return res.status(500).json({ message: 'Unable to verify conversation access.' });
    }
}

module.exports = {
    resolveUserFromToken,
    canAccessChat,
    authenticateToken,
    authorizeChatAccess
};
