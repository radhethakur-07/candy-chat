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
  const { method = 'GET', body = null, auth = true, timeoutMs = 60000 } = options;
  const url = `${getBackendUrl()}${path}`;
  const headers = { Accept: 'application/json' };

  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth && state.token) {
    headers.Authorization = `Bearer ${state.token}`;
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
      if (response.status === 401 && auth && typeof unauthorizedHandler === 'function') {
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

const protectedBlobCache = new Map();

export function revokeCachedProtectedFiles() {
  for (const url of protectedBlobCache.values()) {
    URL.revokeObjectURL(url);
  }
  protectedBlobCache.clear();
}

export async function fetchProtectedFileBlobUrl(fileId, download = false) {
  if (!fileId) return '';
  if (!download && protectedBlobCache.has(fileId)) {
    return protectedBlobCache.get(fileId);
  }
  const url = `${getBackendUrl()}/api/conversa/files/${encodeURIComponent(fileId)}${download ? '?download=1' : ''}`;
  const response = await fetch(url, {
    headers: state.token ? { Authorization: `Bearer ${state.token}` } : {}
  });
  if (!response.ok) {
    if (response.status === 401 && typeof unauthorizedHandler === 'function') {
      unauthorizedHandler('Session expired. Please sign in again.');
    }
    throw new ApiError('Unable to load protected file.', response.status);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  if (!download) {
    protectedBlobCache.set(fileId, objectUrl);
  }
  return objectUrl;
}

export const conversaApi = {
  getStatus: () =>
    request('/api/conversa/status', { method: 'GET', auth: true }),
  listConversations: (q = '') => {
    const qs = q ? `?q=${encodeURIComponent(q)}` : '';
    return request(`/api/conversa/conversations${qs}`, { method: 'GET', auth: true });
  },
  createConversation: (title = '') =>
    request('/api/conversa/conversations', { method: 'POST', body: { title }, auth: true }),
  getConversation: (conversationId) =>
    request(`/api/conversa/conversations/${encodeURIComponent(conversationId)}`, { method: 'GET', auth: true }),
  renameConversation: (conversationId, title) =>
    request(`/api/conversa/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PUT',
      body: { title },
      auth: true
    }),
  deleteConversation: (conversationId) =>
    request(`/api/conversa/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE', auth: true }),
  uploadFile: ({ fileName, mimeType, dataUrl, conversationId = null }) =>
    request('/api/conversa/files', {
      method: 'POST',
      body: { fileName, mimeType, dataUrl, conversationId },
      auth: true,
      timeoutMs: 60000
    }),
  regenerate: (conversationId, messageId) =>
    request(`/api/conversa/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/regenerate`, {
      method: 'POST',
      auth: true,
      timeoutMs: 90000
    }),
  submitFeedback: (messageId, feedback) =>
    request(`/api/conversa/messages/${encodeURIComponent(messageId)}/feedback`, {
      method: 'POST',
      body: { feedback },
      auth: true
    }),
  streamMessage: async ({
    conversationId = null,
    prompt = '',
    attachmentIds = [],
    aspectRatio = '',
    signal = null,
    onMeta = null,
    onDelta = null
  }) => {
    const url = `${getBackendUrl()}/api/conversa/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
      },
      body: JSON.stringify({ conversationId, prompt, attachmentIds, aspectRatio, stream: true }),
      signal
    });

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('text/event-stream')) {
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { message: text };
      }
      if (!response.ok) {
        const msg = data?.message || `Conversa AI request failed (${response.status})`;
        if (response.status === 401 && typeof unauthorizedHandler === 'function') {
          unauthorizedHandler(msg);
        }
        throw new ApiError(msg, response.status, data);
      }
      return data;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalPayload = null;

    const processBlock = (block) => {
      const lines = block.split(/\r?\n/);
      let eventName = 'message';
      const dataLines = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const parsed = JSON.parse(dataLines.join('\n'));
      if (eventName === 'meta') {
        onMeta?.(parsed);
      } else if (eventName === 'delta') {
        onDelta?.(parsed?.text || '');
      } else if (eventName === 'done') {
        finalPayload = parsed;
      } else if (eventName === 'error') {
        throw new ApiError(parsed?.message || 'Conversa AI error.', parsed?.code === 'INSUFFICIENT_CREDITS' ? 402 : 502, parsed);
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        if (block.trim()) processBlock(block);
      }
    }
    if (buffer.trim()) processBlock(buffer);
    return finalPayload;
  }
};

export const billingApi = {
  getPlans: () =>
    request('/api/billing/plans', { method: 'GET', auth: true }),
  createOrder: (planId = 'pro_monthly') =>
    request('/api/billing/orders', { method: 'POST', body: { planId }, auth: true }),
  verifyPayment: (payload) =>
    request('/api/billing/verify', { method: 'POST', body: payload, auth: true }),
  failPayment: (payload) =>
    request('/api/billing/fail', { method: 'POST', body: payload, auth: true }),
  cancelSubscription: (immediate = false) =>
    request('/api/billing/cancel', { method: 'POST', body: { immediate }, auth: true }),
  getHistory: () =>
    request('/api/billing/history', { method: 'GET', auth: true })
};
