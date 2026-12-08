import { getBackendUrl } from './config.js';
import { state } from './state.js';

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn;
}

async function request(path, options = {}) {
  const {
    method = 'GET',
    body = null,
    auth = true,
    tempSession = '',
    ignoreUnauthorized = false,
    timeoutMs = 60000
  } = options;
  const url = `${getBackendUrl()}${path}`;
  const headers = { Accept: 'application/json' };

  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth && state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  if (tempSession) {
    headers['x-temp-session'] = tempSession;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { message: text };
    }

    if (!response.ok) {
      const msg = data?.message || data?.error || `Request failed (${response.status})`;
      if (response.status === 401 && auth && !ignoreUnauthorized && typeof unauthorizedHandler === 'function') {
        unauthorizedHandler(msg);
      }
      throw new ApiError(msg, response.status, data);
    }

    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') {
      throw new ApiError('Request timed out. The server may still be waking up.', 408);
    }
    throw new ApiError('Unable to reach the Candy Chat server. Check your connection.', 0);
  } finally {
    clearTimeout(timeout);
  }
}

export const authApi = {
  login: (email, password) =>
    request('/api/auth/login', { method: 'POST', body: { email, password }, auth: false }),
  signup: (email, password, name) =>
    request('/api/auth/signup', { method: 'POST', body: { email, password, name }, auth: false }),
  verifyOtp: (email, otp) =>
    request('/api/auth/verify-otp', { method: 'POST', body: { email, otp }, auth: false }),
  getMe: () =>
    request('/api/auth/me', { method: 'GET', auth: true })
};

export const usersApi = {
  getProfile: (email) =>
    request(`/api/users/${encodeURIComponent(email)}`, { method: 'GET', auth: true }),
  sendRequest: (myEmail, targetEmail) =>
    request('/api/users/request', { method: 'POST', body: { myEmail, targetEmail }, auth: true }),
  acceptRequest: (myEmail, requesterEmail) =>
    request('/api/users/accept', { method: 'POST', body: { myEmail, requesterEmail }, auth: true }),
  declineRequest: (myEmail, requesterEmail) =>
    request('/api/users/decline', { method: 'POST', body: { myEmail, requesterEmail }, auth: true }),
  updateProfile: (email, name, avatar, removeAvatar = false) =>
    request('/api/users/update', { method: 'PUT', body: { email, name, avatar, removeAvatar }, auth: true })
};

export const groupsApi = {
  list: () =>
    request('/api/groups', { method: 'GET', auth: true }),
  create: ({ name, description = '', memberIds }) =>
    request('/api/groups', { method: 'POST', body: { name, description, memberIds }, auth: true }),
  addMembers: (groupId, memberIds) =>
    request(`/api/groups/${encodeURIComponent(groupId)}/members`, {
      method: 'POST',
      body: { memberIds },
      auth: true
    }),
  leave: (groupId) =>
    request(`/api/groups/${encodeURIComponent(groupId)}/leave`, { method: 'POST', auth: true })
};

export const messagesApi = {
  getHistory: (chatId) =>
    request(`/api/messages/${encodeURIComponent(chatId)}`, { method: 'GET', auth: true }),
  search: (chatId, { q = '', filter = 'all', dateFrom = '', dateTo = '' } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (filter && filter !== 'all') params.set('filter', filter);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    const qs = params.toString();
    return request(`/api/messages/${encodeURIComponent(chatId)}/search${qs ? `?${qs}` : ''}`, {
      method: 'GET',
      auth: true
    });
  },
  markRead: (chatId) =>
    request(`/api/messages/${encodeURIComponent(chatId)}/read`, { method: 'POST', auth: true }),
  edit: (messageId, text) =>
    request(`/api/messages/${encodeURIComponent(messageId)}`, { method: 'PUT', body: { text }, auth: true }),
  react: (messageId, emoji) =>
    request(`/api/messages/${encodeURIComponent(messageId)}/react`, { method: 'POST', body: { emoji }, auth: true }),
  pin: (messageId) =>
    request(`/api/messages/${encodeURIComponent(messageId)}/pin`, { method: 'POST', auth: true }),
  save: (messageId) =>
    request(`/api/messages/${encodeURIComponent(messageId)}/save`, { method: 'POST', auth: true }),
  getSavedList: () =>
    request('/api/messages/saved/list', { method: 'GET', auth: true }),
  forward: ({ messageId, targetChatIds }) =>
    request('/api/messages/forward', { method: 'POST', body: { messageId, targetChatIds }, auth: true })
};

export const aiApi = {
  getStatus: () =>
    request('/api/ai/status', { method: 'GET', auth: true }),
  translate: ({ chatId, messageId, text, targetLanguage }) =>
    request('/api/ai/translate', {
      method: 'POST',
      body: { chatId, messageId, text, targetLanguage },
      auth: true,
      timeoutMs: 45000
    }),
  summarize: ({ chatId, limit = 120 }) =>
    request('/api/ai/summarize', {
      method: 'POST',
      body: { chatId, limit },
      auth: true,
      timeoutMs: 60000
    }),
  smartReply: ({ chatId }) =>
    request('/api/ai/smart-reply', {
      method: 'POST',
      body: { chatId },
      auth: true,
      timeoutMs: 45000
    })
};

export const temporaryRoomsApi = {
  create: ({ lifetimeMinutes = 60 } = {}) =>
    request('/api/temporary-rooms', {
      method: 'POST',
      body: { lifetimeMinutes },
      auth: true
    }),
  listActive: () =>
    request('/api/temporary-rooms/active/me', {
      method: 'GET',
      auth: true
    }),
  resume: (roomId) =>
    request(`/api/temporary-rooms/room/${encodeURIComponent(roomId)}/resume`, {
      method: 'POST',
      auth: true
    }),
  getRoomMessages: (roomId, tempSession = '') =>
    request(`/api/temporary-rooms/room/${encodeURIComponent(roomId)}/messages`, {
      method: 'GET',
      auth: Boolean(state.token),
      tempSession,
      ignoreUnauthorized: true
    }),
  validateInvite: (token, tempSession = '') =>
    request(`/api/temporary-rooms/${encodeURIComponent(token)}`, {
      method: 'GET',
      auth: Boolean(state.token),
      tempSession,
      ignoreUnauthorized: true
    }),
  lookup: (identifier, tempSession = '') =>
    request(`/api/temporary-rooms/lookup/${encodeURIComponent(identifier)}`, {
      method: 'GET',
      auth: Boolean(state.token),
      tempSession,
      ignoreUnauthorized: true
    }),
  join: (token, { displayName = '', sessionToken = '' } = {}) =>
    request(`/api/temporary-rooms/${encodeURIComponent(token)}/join`, {
      method: 'POST',
      body: { displayName, sessionToken },
      auth: Boolean(state.token),
      tempSession: sessionToken,
      ignoreUnauthorized: true
    }),
  joinByIdentifier: (identifier, { displayName = '', sessionToken = '' } = {}) =>
    request(`/api/temporary-rooms/lookup/${encodeURIComponent(identifier)}/join`, {
      method: 'POST',
      body: { displayName, sessionToken },
      auth: Boolean(state.token),
      tempSession: sessionToken,
      ignoreUnauthorized: true
    }),
  end: (roomId) =>
    request(`/api/temporary-rooms/${encodeURIComponent(roomId)}/end`, {
      method: 'POST',
      auth: true
    })
};
