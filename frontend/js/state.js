import { STORAGE_KEYS } from './config.js';

export const GLOBAL_CONTACT = {
  _id: 'global',
  name: 'Global Group',
  role: 'Public Channel',
  email: 'global',
  avatar: ''
};

export const state = {
  // Auth & session
  token: localStorage.getItem(STORAGE_KEYS.TOKEN) || '',
  isAuthenticated: Boolean(localStorage.getItem(STORAGE_KEYS.TOKEN) && localStorage.getItem(STORAGE_KEYS.EMAIL)),
  authMode: 'login', // 'login' | 'signup' | 'verify'
  authEmail: localStorage.getItem(STORAGE_KEYS.EMAIL) || '',
  authPendingEmail: '',
  authLoading: false,
  authCountdown: 0,

  // Current user profile
  myId: localStorage.getItem(STORAGE_KEYS.USER_ID) || '',
  myEmail: localStorage.getItem(STORAGE_KEYS.EMAIL) || '',
  myName: localStorage.getItem(STORAGE_KEYS.USER_NAME) || 'Agent',
  myProfilePic: localStorage.getItem(STORAGE_KEYS.USER_PIC) || '',

  // Contacts & conversations
  friends: [],
  friendRequests: [],
  groups: [],
  onlineUserIds: [],
  searchQuery: '',
  selectedChat: null, // contact object
  messagesByRoom: {}, // roomId -> Message[]
  lastMessageByRoom: {}, // roomId -> { text, time, senderName }
  unreadByRoom: {}, // roomId -> number
  loadingMessages: false,
  typingUsersByRoom: {}, // roomId -> { userId, userName }

  // Composer & attachments
  draftByRoom: {}, // roomId -> string
  selectedFile: null, // { data, type, name }
  emojiPickerOpen: false,
  replyingTo: null, // { id, senderName, text, attachmentType, fileName }
  editingMessage: null, // { id, chatId, text }

  // Advanced In-Chat Search
  searchOpen: false,
  searchQueryInChat: '',
  searchFilter: 'all', // 'all' | 'media' | 'links' | 'mine' | 'others' | 'pinned' | 'saved'
  searchDateFrom: '',
  searchDateTo: '',
  searchResults: null,
  searchLoading: false,
  highlightedMsgId: null,

  // AI features state
  aiStatus: { configured: null, model: null },
  translationsByMsgId: {}, // msgId -> { translatedText, targetLanguage, detectedSourceLanguage, showOriginal, loading, error }
  smartRepliesByRoom: {}, // roomId -> { loading, error, noReplyNeeded, contextNote, suggestions }
  smartRepliesOpen: false,

  // Conversa AI workspace state
  conversa: {
    status: null,
    conversations: [],
    activeConversation: null,
    messages: [],
    searchQuery: '',
    pendingAttachments: [],
    loadingList: false,
    loadingMessages: false,
    generating: false,
    streamingText: '',
    streamingIntentLabel: '',
    drawerOpen: false
  },

  // UI & Mobile Navigation
  mobileTab: 'chats', // 'chats' | 'contacts' | 'ai' | 'profile'
  mobileChatOpen: false,
  socketConnected: false,
  openHeaderMenu: false,
  openMessageMenuId: null,
  openReactionPickerMsgId: null
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(reason = 'state') {
  for (const listener of listeners) {
    listener(state, reason);
  }
}

export function setState(patch, reason = 'state') {
  Object.assign(state, patch);
  notify(reason);
}

export function getRoomIdForContact(contact, myId = state.myId) {
  if (!contact || !myId) return null;
  if (contact._id === 'global') return 'global';
  if (contact.isGroup || String(contact._id).startsWith('group_')) {
    return contact.chatId || (String(contact._id).startsWith('group_') ? contact._id : `group_${contact._id}`);
  }
  return [myId, contact._id].sort().join('_');
}

export function getCurrentRoomId() {
  return getRoomIdForContact(state.selectedChat, state.myId);
}

export function getAllContacts() {
  const groupContacts = (state.groups || []).map((g) => ({
    _id: `group_${g._id}`,
    groupId: g._id,
    chatId: `group_${g._id}`,
    isGroup: true,
    name: g.name,
    description: g.description || '',
    creator: g.creator || null,
    members: Array.isArray(g.members) ? g.members : [],
    role: `${Array.isArray(g.members) ? g.members.length : 1} members`,
    email: 'group',
    avatar: g.avatar || ''
  }));

  return [
    GLOBAL_CONTACT,
    ...groupContacts,
    ...state.friends.map((f) => ({ ...f, role: 'Friend' }))
  ];
}

export function isContactOnline(contact) {
  if (!contact) return false;
  if (contact._id === 'global') return true;
  if (contact.isGroup) {
    return (contact.members || []).some((m) => m._id !== state.myId && state.onlineUserIds.includes(m._id));
  }
  return state.onlineUserIds.includes(contact._id);
}

export function isMyMessage(msg) {
  if (!msg) return false;
  if (msg.senderId && state.myId) {
    return msg.senderId === state.myId;
  }
  if (msg.senderEmail && state.myEmail) {
    return msg.senderEmail.toLowerCase() === state.myEmail.toLowerCase();
  }
  return msg.sender === 'me';
}

export function clearSessionStorage() {
  localStorage.removeItem(STORAGE_KEYS.TOKEN);
  localStorage.removeItem(STORAGE_KEYS.EMAIL);
  localStorage.removeItem(STORAGE_KEYS.USER_ID);
  localStorage.removeItem(STORAGE_KEYS.USER_NAME);
  localStorage.removeItem(STORAGE_KEYS.USER_PIC);
}

export function navigateHash(hashPath) {
  if (typeof window === 'undefined') return;
  const target = hashPath.startsWith('#') ? hashPath : `#${hashPath}`;
  if (window.location.hash !== target) {
    window.location.hash = target;
  }
}
