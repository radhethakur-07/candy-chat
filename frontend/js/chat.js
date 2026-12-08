import { io } from './vendor/socket.io.esm.min.js';
import { getBackendUrl, STORAGE_KEYS } from './config.js';
import { usersApi, messagesApi, aiApi, groupsApi } from './api.js';
import {
  state,
  setState,
  getAllContacts,
  getRoomIdForContact,
  getCurrentRoomId,
  isContactOnline,
  navigateHash
} from './state.js';
import {
  renderTemporaryDashboard,
  fetchActiveTemporaryRooms,
  buildTempInviteUrl,
  getStoredInviteToken
} from './temporary-chat.js';
import { icon } from './icons.js';
import { escapeHtml, showToast, openModal, closeModal, showConfirm, syncThemeToggleButtons } from './ui.js';
import { renderEmojiPicker } from './emoji-picker.js';
import {
  openTranslateModal,
  openSummaryModal,
  triggerSmartReplies,
  renderSmartReplyBarMarkup,
  renderMobileAiAssistantView
} from './ai-features.js';
import { renderMessageStream, scrollMessagesToBottom } from './messages.js';

let socket = null;
let typingStopTimer = null;
let rootEl = null;
let onLogoutCallback = null;
let documentClickBound = false;

// Voice-to-Text (Web Speech API) state
let speechRecognition = null;
let isVoiceListening = false;
let voiceBaseText = '';
let voiceFinalTranscript = '';

function renderAvatar(name, avatarUrl, { sizeClass = '', showStatus = false, isOnline = false, isGlobal = false, isGroup = false } = {}) {
  const initial = (name || 'A').trim().charAt(0).toUpperCase() || 'A';
  const extraClass = isGlobal ? 'avatar-global' : isGroup ? 'avatar-group' : '';
  const inner = isGlobal && !avatarUrl
    ? `<img src="./assets/global-group.png" alt="${escapeHtml(name)}" class="avatar-img avatar-img-contain" />`
    : isGroup && !avatarUrl
      ? `<img src="./assets/user-group.png" alt="${escapeHtml(name)}" class="avatar-img avatar-img-contain" />`
      : avatarUrl
        ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" class="avatar-img" />`
        : escapeHtml(initial);

  return `
    <div class="avatar ${sizeClass} ${extraClass}">
      ${inner}
      ${showStatus ? `<span class="status-dot ${isOnline ? 'is-online' : ''}" title="${isOnline ? 'Online' : 'Offline'}"></span>` : ''}
    </div>
  `;
}

function renderPngIcon(fileName, extraClass = '', baseClass = 'composer-png-icon') {
  const cls = [baseClass, extraClass].filter(Boolean).join(' ');
  return `<img src="./assets/${fileName}" alt="" class="${cls}" aria-hidden="true" />`;
}

function syncLastMessageForRoom(roomId) {
  const list = state.messagesByRoom[roomId] || [];
  if (list.length === 0) {
    delete state.lastMessageByRoom[roomId];
    return;
  }
  const last = list[list.length - 1];
  state.lastMessageByRoom[roomId] = {
    text: last.text?.trim() || (last.attachment ? `Sent ${last.attachmentType === 'image' ? 'an image' : last.fileName || 'a file'}` : ''),
    time: last.time || '',
    senderName: last.senderName || ''
  };
}

function appendMessageUnique(roomId, msg) {
  if (!roomId || !msg) return false;
  const list = state.messagesByRoom[roomId] || [];
  if (list.some((existing) => existing.id === msg.id)) {
    return false;
  }
  state.messagesByRoom[roomId] = [...list, msg];
  syncLastMessageForRoom(roomId);
  return true;
}

function syncProfileToStorage(user) {
  if (!user) return;
  if (user._id) localStorage.setItem(STORAGE_KEYS.USER_ID, user._id);
  if (user.email) localStorage.setItem(STORAGE_KEYS.EMAIL, user.email);
  if (user.name) localStorage.setItem(STORAGE_KEYS.USER_NAME, user.name);
  if (typeof user.avatar === 'string') {
    if (user.avatar) localStorage.setItem(STORAGE_KEYS.USER_PIC, user.avatar);
    else localStorage.removeItem(STORAGE_KEYS.USER_PIC);
  }
}

async function fetchUserProfile() {
  if (!state.myEmail) return;
  try {
    const user = await usersApi.getProfile(state.myEmail);
    syncProfileToStorage(user);
    setState({
      myId: user._id || state.myId,
      myName: user.name || state.myName || 'Agent',
      myProfilePic: user.avatar || '',
      friends: Array.isArray(user.friends) ? user.friends : [],
      friendRequests: Array.isArray(user.friendRequests) ? user.friendRequests : []
    }, 'profile-loaded');
  } catch (err) {
    console.error('Failed to load profile:', err);
  }
}

async function fetchAiAvailability() {
  try {
    const res = await aiApi.getStatus();
    state.aiStatus = res;
  } catch {
    // Non-blocking
  }
}

async function fetchUserGroups() {
  try {
    const groups = await groupsApi.list();
    state.groups = Array.isArray(groups) ? groups : [];
  } catch (err) {
    console.error('Failed to load groups:', err);
  }
}

async function fetchRoomHistory(roomId) {
  if (!roomId) return;
  state.loadingMessages = true;
  updateChatViewOnly();
  try {
    const messages = await messagesApi.getHistory(roomId);
    state.messagesByRoom[roomId] = Array.isArray(messages) ? messages : [];
    syncLastMessageForRoom(roomId);
    if (roomId === getCurrentRoomId() && (window.innerWidth >= 768 || state.mobileChatOpen)) {
      socket?.emit('mark_read', roomId);
    }
  } catch (err) {
    showToast(err.message || 'Unable to load conversation messages.', 'error');
  } finally {
    state.loadingMessages = false;
    updateChatViewOnly();
    scrollMessagesToBottom(rootEl?.querySelector('#messages-scroll'));
  }
}

function connectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  socket = io(getBackendUrl(), {
    auth: { token: state.token },
    reconnectionAttempts: 10,
    reconnectionDelay: 1500
  });

  socket.on('connect', () => {
    state.socketConnected = true;
    const roomId = getCurrentRoomId();
    if (roomId) {
      socket.emit('join_room', roomId);
      if (window.innerWidth >= 768 || state.mobileChatOpen) {
        socket.emit('mark_read', roomId);
      }
    }
    updateConnectionBanner();
  });

  socket.on('disconnect', () => {
    state.socketConnected = false;
    updateConnectionBanner();
  });

  socket.on('connect_error', (err) => {
    state.socketConnected = false;
    console.warn('Socket connection error:', err?.message || err);
    updateConnectionBanner();
  });

  socket.on('online_users', (userIds) => {
    state.onlineUserIds = Array.isArray(userIds) ? userIds : [];
    updateSidebarList();
    updateChatHeader();
    updateMobileTabViews();
  });

  socket.on('receive_message', (data) => {
    if (!data?.chatId) return;
    const added = appendMessageUnique(data.chatId, data);
    if (!added) return;

    const currentRoom = getCurrentRoomId();
    const activelyViewing = data.chatId === currentRoom && (window.innerWidth >= 768 || state.mobileChatOpen);
    if (!activelyViewing) {
      state.unreadByRoom[data.chatId] = (state.unreadByRoom[data.chatId] || 0) + 1;
    } else {
      socket?.emit('mark_read', data.chatId);
    }

    updateSidebarList();
    if (data.chatId === currentRoom) {
      updateChatMessages();
      updatePinnedBanner();
      scrollMessagesToBottom(rootEl?.querySelector('#messages-scroll'));
    }
  });

  socket.on('messages_read', ({ chatId, readerId, readerName, readAt } = {}) => {
    if (!chatId || !readerId || !Array.isArray(state.messagesByRoom[chatId])) return;
    state.messagesByRoom[chatId] = state.messagesByRoom[chatId].map((m) => {
      if (m.senderId === readerId) return m;
      const deliveredTo = Array.isArray(m.deliveredTo) ? [...m.deliveredTo] : [];
      if (!deliveredTo.includes(readerId)) deliveredTo.push(readerId);
      const readBy = Array.isArray(m.readBy) ? [...m.readBy] : [];
      if (!readBy.some((r) => r.userId === readerId)) {
        readBy.push({ userId: readerId, userName: readerName || 'Member', readAt: readAt || new Date().toISOString() });
      }
      return { ...m, deliveredTo, readBy };
    });
    if (chatId === getCurrentRoomId()) {
      updateChatMessages();
    }
  });

  socket.on('message_edited', ({ id, chatId, text, edited, editedAt } = {}) => {
    if (!id || !chatId || !Array.isArray(state.messagesByRoom[chatId])) return;
    state.messagesByRoom[chatId] = state.messagesByRoom[chatId].map((m) =>
      m.id === id ? { ...m, text, edited: Boolean(edited), editedAt } : m
    );
    syncLastMessageForRoom(chatId);
    updateSidebarList();
    if (chatId === getCurrentRoomId()) {
      updateChatMessages();
      updatePinnedBanner();
    }
  });

  socket.on('message_reacted', ({ id, chatId, reactions } = {}) => {
    if (!id || !chatId || !Array.isArray(state.messagesByRoom[chatId])) return;
    state.messagesByRoom[chatId] = state.messagesByRoom[chatId].map((m) =>
      m.id === id ? { ...m, reactions: Array.isArray(reactions) ? reactions : [] } : m
    );
    if (chatId === getCurrentRoomId()) {
      updateChatMessages();
    }
  });

  socket.on('message_pinned', ({ id, chatId, isPinned, pinnedBy, pinnedAt } = {}) => {
    if (!id || !chatId || !Array.isArray(state.messagesByRoom[chatId])) return;
    state.messagesByRoom[chatId] = state.messagesByRoom[chatId].map((m) =>
      m.id === id ? { ...m, isPinned: Boolean(isPinned), pinnedBy, pinnedAt } : m
    );
    if (chatId === getCurrentRoomId()) {
      updatePinnedBanner();
      updateChatMessages();
    }
  });

  socket.on('message_saved', ({ id, chatId, savedBy } = {}) => {
    if (!id || !chatId || !Array.isArray(state.messagesByRoom[chatId])) return;
    state.messagesByRoom[chatId] = state.messagesByRoom[chatId].map((m) =>
      m.id === id ? { ...m, savedBy: Array.isArray(savedBy) ? savedBy : [] } : m
    );
    if (chatId === getCurrentRoomId()) {
      updateChatMessages();
    }
  });

  socket.on('message_deleted', (payload) => {
    const deletedId = typeof payload === 'string' ? payload : payload?.id;
    const targetRoom = typeof payload === 'object' ? payload?.chatId : null;
    if (!deletedId) return;

    const rooms = targetRoom ? [targetRoom] : Object.keys(state.messagesByRoom);
    for (const rId of rooms) {
      if (Array.isArray(state.messagesByRoom[rId])) {
        state.messagesByRoom[rId] = state.messagesByRoom[rId].filter((m) => m.id !== deletedId);
        syncLastMessageForRoom(rId);
      }
    }
    if (rooms.includes(getCurrentRoomId())) {
      updatePinnedBanner();
      updateChatMessages();
    }
    updateSidebarList();
  });

  socket.on('chat_cleared', (clearedRoomId) => {
    if (!clearedRoomId) return;
    state.messagesByRoom[clearedRoomId] = [];
    delete state.lastMessageByRoom[clearedRoomId];
    if (getCurrentRoomId() === clearedRoomId) {
      updateChatMessages();
    }
    updateSidebarList();
  });

  socket.on('user_typing', (payload) => {
    const roomId = typeof payload === 'string' ? payload : payload?.roomId;
    if (!roomId) return;
    state.typingUsersByRoom[roomId] = typeof payload === 'object' ? payload : { roomId, userName: 'Contact' };
    if (roomId === getCurrentRoomId()) {
      updateChatMessages();
      updateChatHeader();
      scrollMessagesToBottom(rootEl?.querySelector('#messages-scroll'));
    }
    updateSidebarList();
  });

  socket.on('user_stopped_typing', (payload) => {
    const roomId = typeof payload === 'string' ? payload : payload?.roomId;
    if (!roomId) return;
    delete state.typingUsersByRoom[roomId];
    if (roomId === getCurrentRoomId()) {
      updateChatMessages();
      updateChatHeader();
    }
    updateSidebarList();
  });

  socket.on('friend_request_received', (requester) => {
    if (!requester?._id) return;
    if (!state.friendRequests.some((r) => r._id === requester._id)) {
      state.friendRequests = [requester, ...state.friendRequests];
      showToast(`New friend request from ${requester.name || requester.email}`, 'info');
      renderWorkspace();
    }
  });

  socket.on('friend_request_accepted', (friend) => {
    if (!friend?._id) return;
    if (!state.friends.some((f) => f._id === friend._id)) {
      state.friends = [...state.friends, friend];
      showToast(`${friend.name || friend.email} accepted your friend request!`, 'success');
      renderWorkspace();
    }
  });

  socket.on('group_created', (group) => {
    if (!group?._id) return;
    if (!state.groups.some((g) => g._id === group._id)) {
      state.groups = [group, ...state.groups];
      if (group.creator?._id !== state.myId) {
        showToast(`Added to group "${group.name}"`, 'info');
      }
      updateSidebarList();
      updateMobileTabViews();
    }
  });

  socket.on('group_updated', (updatedGroup) => {
    if (!updatedGroup?._id) return;
    const exists = state.groups.some((g) => g._id === updatedGroup._id);
    state.groups = exists
      ? state.groups.map((g) => (g._id === updatedGroup._id ? updatedGroup : g))
      : [updatedGroup, ...state.groups];

    if (state.selectedChat?.groupId === updatedGroup._id) {
      const fresh = getAllContacts().find((c) => c.groupId === updatedGroup._id);
      if (fresh) state.selectedChat = fresh;
      updateChatHeader();
    }
    updateSidebarList();
    updateMobileTabViews();
  });

  socket.on('group_removed', (groupId) => {
    if (!groupId) return;
    state.groups = state.groups.filter((g) => g._id !== groupId);
    if (state.selectedChat?.groupId === groupId) {
      state.selectedChat = null;
      state.mobileChatOpen = false;
      updateShellClasses();
      updateChatViewOnly();
    }
    updateSidebarList();
    updateMobileTabViews();
  });

  socket.on('temporary_room_status_updated', (payload) => {
    const updatedRoom = payload?.room;
    if (!updatedRoom?.roomId) return;
    const exists = (state.temporaryRooms || []).some((entry) => entry.room?.roomId === updatedRoom.roomId);
    if (!exists) return;
    state.temporaryRooms = state.temporaryRooms.map((entry) =>
      entry.room?.roomId === updatedRoom.roomId
        ? { ...entry, room: { ...entry.room, ...updatedRoom } }
        : entry
    );
    updateSidebarTempButton();
    refreshVisibleTemporaryDashboards();
  });

  const handleTemporaryRoomGone = (payload) => {
    const endedRoomId = payload?.roomId;
    if (!endedRoomId) return;
    state.temporaryRooms = (state.temporaryRooms || []).filter((entry) => entry.room?.roomId !== endedRoomId);
    updateSidebarTempButton();
    refreshVisibleTemporaryDashboards();
  };

  socket.on('temporary_room_ended', handleTemporaryRoomGone);
  socket.on('temporary_room_expired', handleTemporaryRoomGone);
}

function compressProfileImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > height) {
          if (width > 150) {
            height *= 150 / width;
            width = 150;
          }
        } else if (height > 150) {
          width *= 150 / height;
          height = 150;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.src = event.target.result;
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

async function handleSaveProfile(nameValue, avatarValue) {
  const cleanName = (nameValue || '').trim();
  if (!cleanName) {
    showToast('Display name cannot be empty.', 'error');
    return false;
  }
  try {
    const removeAvatar = !avatarValue;
    const res = await usersApi.updateProfile(state.myEmail, cleanName, avatarValue || '', removeAvatar);
    const updatedName = res?.user?.name || cleanName;
    const updatedAvatar = typeof res?.user?.avatar === 'string' ? res.user.avatar : (avatarValue || '');
    localStorage.setItem(STORAGE_KEYS.USER_NAME, updatedName);
    if (updatedAvatar) localStorage.setItem(STORAGE_KEYS.USER_PIC, updatedAvatar);
    else localStorage.removeItem(STORAGE_KEYS.USER_PIC);
    state.myName = updatedName;
    state.myProfilePic = updatedAvatar;
    showToast('Profile saved.', 'success');
    renderWorkspace();
    return true;
  } catch (err) {
    showToast(err.message || 'Failed to update profile.', 'error');
    return false;
  }
}

async function handleDeleteProfilePic(currentNameValue) {
  const cleanName = (currentNameValue || state.myName || 'Agent').trim();
  try {
    await usersApi.updateProfile(state.myEmail, cleanName, '', true);
    localStorage.removeItem(STORAGE_KEYS.USER_PIC);
    state.myProfilePic = '';
    if (cleanName) {
      state.myName = cleanName;
      localStorage.setItem(STORAGE_KEYS.USER_NAME, cleanName);
    }
    showToast('Profile picture removed.', 'info');
    return true;
  } catch (err) {
    showToast(err.message || 'Failed to remove profile picture.', 'error');
    return false;
  }
}

async function handleSendFriendRequest(emailValue) {
  const targetEmail = (emailValue || '').trim().toLowerCase();
  if (!targetEmail) return false;
  try {
    const res = await usersApi.sendRequest(state.myEmail, targetEmail);
    showToast(res?.message || 'Friend request sent!', 'success');
    return true;
  } catch (err) {
    showToast(err.message || 'Could not send friend request.', 'error');
    return false;
  }
}

async function handleAcceptRequest(requesterEmail) {
  try {
    await usersApi.acceptRequest(state.myEmail, requesterEmail);
    showToast('Friend request accepted!', 'success');
    await fetchUserProfile();
    renderWorkspace();
  } catch (err) {
    showToast(err.message || 'Failed to accept request.', 'error');
  }
}

async function handleDeclineRequest(requesterEmail) {
  try {
    await usersApi.declineRequest(state.myEmail, requesterEmail);
    showToast('Friend request declined.', 'info');
    await fetchUserProfile();
    renderWorkspace();
  } catch (err) {
    showToast(err.message || 'Failed to decline request.', 'error');
  }
}

function openNotificationsModal() {
  const renderModalContent = (card) => {
    const body = card.querySelector('.modal-body');
    if (!body) return;
    if (state.friendRequests.length === 0) {
      body.innerHTML = `
        <div class="empty-state" style="padding:20px 8px;">
          <div class="empty-state-icon">${icon('bell')}</div>
          <div class="empty-state-title">All caught up</div>
          <p class="empty-state-desc">You have no pending friend requests right now.</p>
        </div>
      `;
      return;
    }

    body.innerHTML = `
      <div class="request-list">
        ${state.friendRequests.map((req) => `
          <div class="request-card">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              ${renderAvatar(req.name || 'Agent', req.avatar, { sizeClass: '' })}
              <div style="min-width:0;">
                <div style="font-family:var(--font-heading);font-weight:600;color:var(--text-heading);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(req.name || 'Agent')}</div>
                <div style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(req.email)}</div>
              </div>
            </div>
            <div class="request-actions">
              <button type="button" class="btn btn-sage" style="min-height:36px;padding:0 12px;" data-accept-email="${escapeHtml(req.email)}">
                ${icon('check')} Accept
              </button>
              <button type="button" class="btn btn-ghost" style="min-height:36px;padding:0 10px;" data-decline-email="${escapeHtml(req.email)}" aria-label="Decline">
                ${icon('x')}
              </button>
            </div>
          </div>
        `).join('')}
      </div>
    `;

    body.querySelectorAll('[data-accept-email]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await handleAcceptRequest(btn.getAttribute('data-accept-email'));
        renderModalContent(card);
      });
    });

    body.querySelectorAll('[data-decline-email]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await handleDeclineRequest(btn.getAttribute('data-decline-email'));
        renderModalContent(card);
      });
    });
  };

  openModal({
    title: 'Friend Requests',
    iconName: 'bell',
    bodyHtml: '<div></div>',
    onMount: (card) => renderModalContent(card)
  });
}

function openProfileModal() {
  openModal({
    title: 'Profile & Settings',
    iconName: 'user',
    bodyHtml: `
      <form id="profile-modal-form" style="display:flex;flex-direction:column;gap:16px;">
        <div style="display:flex;align-items:flex-start;gap:16px;">
          <div style="position:relative;cursor:pointer;flex-shrink:0;" id="modal-avatar-trigger" title="Change profile photo">
            <div id="modal-avatar-preview">
              ${renderAvatar(state.myName, state.myProfilePic, { sizeClass: 'avatar-xl' })}
            </div>
            <span style="position:absolute;bottom:-2px;right:-2px;width:28px;height:28px;border-radius:99px;background:var(--brand-accent);color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid var(--surface-main);">
              ${icon('camera')}
            </span>
            <input type="file" id="modal-avatar-input" accept="image/*" class="sr-only" />
          </div>
          <div style="min-width:0;flex:1;">
            <div style="font-family:var(--font-heading);font-size:16px;font-weight:600;color:var(--text-heading);">${escapeHtml(state.myName)}</div>
            <div style="font-size:13px;color:var(--text-secondary);word-break:break-all;">${escapeHtml(state.myEmail)}</div>
            <div class="profile-photo-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="modal-upload-photo-btn">
                ${icon('camera')} Change Photo
              </button>
              <button
                type="button"
                class="btn btn-danger-soft btn-sm"
                id="modal-remove-photo-btn"
                ${state.myProfilePic ? '' : 'style="display:none;"'}
              >
                ${icon('trash')} Remove Photo
              </button>
            </div>
          </div>
        </div>

        <div class="field-group">
          <label class="field-label" for="modal-name-input">Display Name</label>
          <input id="modal-name-input" type="text" maxlength="60" required class="text-input" value="${escapeHtml(state.myName)}" />
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:4px;">
          <button type="button" class="btn btn-danger-soft" id="modal-logout-btn">
            ${icon('logOut')} Sign Out
          </button>
          <button type="submit" class="btn btn-primary" id="modal-profile-save">Save Changes</button>
        </div>
      </form>
    `,
    onMount: (card) => {
      let pendingAvatar = state.myProfilePic;
      const fileInput = card.querySelector('#modal-avatar-input');
      const trigger = card.querySelector('#modal-avatar-trigger');
      const uploadBtn = card.querySelector('#modal-upload-photo-btn');
      const removeBtn = card.querySelector('#modal-remove-photo-btn');
      const previewEl = card.querySelector('#modal-avatar-preview');
      const nameInput = card.querySelector('#modal-name-input');

      const syncRemoveVisibility = () => {
        if (removeBtn) removeBtn.style.display = pendingAvatar ? 'inline-flex' : 'none';
      };

      trigger?.addEventListener('click', () => fileInput?.click());
      uploadBtn?.addEventListener('click', () => fileInput?.click());
      fileInput?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          pendingAvatar = await compressProfileImage(file);
          if (previewEl) {
            previewEl.innerHTML = renderAvatar(nameInput?.value || state.myName, pendingAvatar, { sizeClass: 'avatar-xl' });
          }
          syncRemoveVisibility();
        } catch (err) {
          showToast(err.message || 'Could not process image.', 'error');
        }
      });

      removeBtn?.addEventListener('click', async () => {
        removeBtn.disabled = true;
        const ok = await handleDeleteProfilePic(nameInput?.value);
        removeBtn.disabled = false;
        if (ok) {
          pendingAvatar = '';
          if (previewEl) {
            previewEl.innerHTML = renderAvatar(nameInput?.value || state.myName, '', { sizeClass: 'avatar-xl' });
          }
          syncRemoveVisibility();
          // Refresh sidebar profile footer without closing the modal
          const sidebarProfile = rootEl?.querySelector('#open-profile-modal-btn');
          if (sidebarProfile) {
            sidebarProfile.innerHTML = `
              ${renderAvatar(state.myName, '', { showStatus: true, isOnline: true })}
              <div class="profile-text">
                <div class="profile-name">${escapeHtml(state.myName)}</div>
                <div class="profile-email">${escapeHtml(state.myEmail)}</div>
              </div>
            `;
          }
        }
      });

      card.querySelector('#profile-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saveBtn = card.querySelector('#modal-profile-save');
        if (saveBtn) saveBtn.disabled = true;
        const ok = await handleSaveProfile(nameInput?.value, pendingAvatar);
        if (ok) closeModal();
        else if (saveBtn) saveBtn.disabled = false;
      });

      card.querySelector('#modal-logout-btn')?.addEventListener('click', () => {
        closeModal();
        onLogoutCallback?.();
      });
    }
  });
}

function openCreateGroupModal() {
  const friends = state.friends || [];
  if (friends.length === 0) {
    showToast('Add at least one friend first to create a group chat.', 'info');
    return;
  }

  const selectedIds = new Set();
  let filterQuery = '';

  openModal({
    title: 'Create Group Chat',
    iconName: 'users',
    bodyHtml: `
      <form id="create-group-form" style="display:flex;flex-direction:column;gap:14px;">
        <div class="field-group">
          <label class="field-label" for="group-name-input">Group Name</label>
          <input id="group-name-input" type="text" required maxlength="60" class="text-input" placeholder="e.g. Weekend Trip, Design Team" />
        </div>

        <div class="field-group">
          <label class="field-label" for="group-desc-input">Description (optional)</label>
          <input id="group-desc-input" type="text" maxlength="200" class="text-input" placeholder="What is this group about?" />
        </div>

        <div class="field-group">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <label class="field-label" for="group-friend-search">Select Friends</label>
            <span class="badge-pill is-sage" id="group-selected-count">0 selected</span>
          </div>
          <div class="input-wrap">
            <span class="input-icon">${icon('search')}</span>
            <input id="group-friend-search" type="search" class="text-input has-left-icon" placeholder="Filter friends..." />
          </div>
          <div class="member-checklist" id="group-member-checklist"></div>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:10px;padding-top:4px;">
          <button type="button" class="btn btn-secondary" data-group-cancel>Cancel</button>
          <button type="submit" class="btn btn-primary" id="create-group-submit-btn">Create Group</button>
        </div>
      </form>
    `,
    onMount: (card) => {
      const checklistEl = card.querySelector('#group-member-checklist');
      const countEl = card.querySelector('#group-selected-count');
      const searchEl = card.querySelector('#group-friend-search');

      const renderFriendsList = () => {
        if (!checklistEl) return;
        const q = filterQuery.trim().toLowerCase();
        const filtered = friends.filter((f) => {
          if (!q) return true;
          return (f.name || '').toLowerCase().includes(q) || (f.email || '').toLowerCase().includes(q);
        });
        if (filtered.length === 0) {
          checklistEl.innerHTML = '<p class="empty-state-desc" style="padding:14px 4px;text-align:center;">No friends match your filter.</p>';
          return;
        }
        checklistEl.innerHTML = filtered.map((f) => {
          const checked = selectedIds.has(f._id);
          const online = isContactOnline(f);
          return `
            <label class="member-check-row ${checked ? 'is-checked' : ''}" data-member-row="${escapeHtml(f._id)}">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                ${renderAvatar(f.name, f.avatar, { sizeClass: 'avatar-sm', showStatus: true, isOnline: online })}
                <div style="min-width:0;">
                  <div style="font-family:var(--font-heading);font-weight:600;color:var(--text-heading);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(f.name || 'Agent')}</div>
                  <div style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(f.email)}</div>
                </div>
              </div>
              <input type="checkbox" class="member-check-box" value="${escapeHtml(f._id)}" ${checked ? 'checked' : ''} />
            </label>
          `;
        }).join('');

        checklistEl.querySelectorAll('.member-check-box').forEach((cb) => {
          cb.addEventListener('change', () => {
            const id = cb.value;
            if (cb.checked) selectedIds.add(id);
            else selectedIds.delete(id);
            cb.closest('.member-check-row')?.classList.toggle('is-checked', cb.checked);
            if (countEl) countEl.textContent = `${selectedIds.size} selected`;
          });
        });
      };

      renderFriendsList();

      searchEl?.addEventListener('input', (e) => {
        filterQuery = e.target.value;
        renderFriendsList();
      });

      card.querySelector('[data-group-cancel]')?.addEventListener('click', closeModal);

      card.querySelector('#create-group-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = card.querySelector('#group-name-input')?.value.trim() || '';
        const description = card.querySelector('#group-desc-input')?.value.trim() || '';
        const submitBtn = card.querySelector('#create-group-submit-btn');

        if (!name) {
          showToast('Please enter a group name.', 'error');
          return;
        }
        if (selectedIds.size === 0) {
          showToast('Select at least one friend to add to the group.', 'error');
          return;
        }

        if (submitBtn) submitBtn.disabled = true;
        try {
          const created = await groupsApi.create({
            name,
            description,
            memberIds: Array.from(selectedIds)
          });
          if (!state.groups.some((g) => g._id === created._id)) {
            state.groups = [created, ...state.groups];
          }
          closeModal();
          showToast(`Group "${created.name}" created!`, 'success');
          const groupContact = getAllContacts().find((c) => c.groupId === created._id);
          if (groupContact) {
            state.mobileTab = 'chats';
            selectConversation(groupContact);
          } else {
            updateSidebarList();
          }
        } catch (err) {
          showToast(err.message || 'Could not create group.', 'error');
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  });
}

function openGroupInfoModal(groupContact) {
  if (!groupContact?.groupId) return;
  const currentGroup = state.groups.find((g) => g._id === groupContact.groupId) || groupContact;
  const members = Array.isArray(currentGroup.members) ? currentGroup.members : [];
  const memberIdSet = new Set(members.map((m) => m._id));
  const addableFriends = (state.friends || []).filter((f) => !memberIdSet.has(f._id));
  const creatorId = currentGroup.creator?._id || currentGroup.creator;

  openModal({
    title: 'Group Info & Members',
    iconName: 'users',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div style="display:flex;align-items:center;gap:12px;">
          ${renderAvatar(currentGroup.name, currentGroup.avatar, { sizeClass: 'avatar-lg', isGroup: true })}
          <div style="min-width:0;flex:1;">
            <div style="font-family:var(--font-heading);font-size:17px;font-weight:600;color:var(--text-heading);">${escapeHtml(currentGroup.name)}</div>
            ${currentGroup.description ? `<div style="font-size:13px;color:var(--text-secondary);margin-top:2px;">${escapeHtml(currentGroup.description)}</div>` : ''}
            <div style="margin-top:4px;font-size:12.5px;color:var(--text-secondary);">
              ${members.length} members
            </div>
          </div>
        </div>

        <div>
          <div class="field-label" style="margin-bottom:8px;">Members</div>
          <div class="request-list" style="max-height:200px;overflow-y:auto;">
            ${members.map((m) => {
              const online = m._id === state.myId || state.onlineUserIds.includes(m._id);
              const isCreator = creatorId && m._id === creatorId;
              return `
                <div class="request-card">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                    ${renderAvatar(m.name, m.avatar, { sizeClass: 'avatar-sm', showStatus: true, isOnline: online })}
                    <div style="min-width:0;">
                      <div style="font-weight:600;color:var(--text-heading);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${escapeHtml(m.name || 'Agent')}${m._id === state.myId ? ' (You)' : ''}
                      </div>
                      <div style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.email)}</div>
                    </div>
                  </div>
                  ${isCreator ? '<span style="font-size:12px;font-weight:600;color:var(--text-muted);flex-shrink:0;">Creator</span>' : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>

        ${addableFriends.length > 0 ? `
          <form id="add-group-members-form" style="display:flex;flex-direction:column;gap:8px;padding-top:4px;border-top:1px solid var(--border);">
            <div class="field-label">Add More Friends</div>
            <div style="display:flex;gap:8px;">
              <select id="add-group-friend-select" class="text-input" style="flex:1;min-height:40px;">
                ${addableFriends.map((f) => `<option value="${escapeHtml(f._id)}">${escapeHtml(f.name)} (${escapeHtml(f.email)})</option>`).join('')}
              </select>
              <button type="submit" class="btn btn-primary" style="min-height:40px;">Add</button>
            </div>
          </form>
        ` : ''}

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:6px;border-top:1px solid var(--border);">
          <button type="button" class="btn btn-danger-soft" id="leave-group-btn">
            ${icon('logOut')} Leave Group
          </button>
          <button type="button" class="btn btn-secondary" data-group-info-close>Close</button>
        </div>
      </div>
    `,
    onMount: (card) => {
      card.querySelector('[data-group-info-close]')?.addEventListener('click', closeModal);

      card.querySelector('#add-group-members-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const selectEl = card.querySelector('#add-group-friend-select');
        const friendId = selectEl?.value;
        if (!friendId) return;
        try {
          const updated = await groupsApi.addMembers(currentGroup._id, [friendId]);
          state.groups = state.groups.map((g) => (g._id === updated._id ? updated : g));
          const fresh = getAllContacts().find((c) => c.groupId === updated._id);
          if (fresh) state.selectedChat = fresh;
          showToast('Friend added to group!', 'success');
          closeModal();
          updateChatHeader();
          updateSidebarList();
        } catch (err) {
          showToast(err.message || 'Could not add friend.', 'error');
        }
      });

      card.querySelector('#leave-group-btn')?.addEventListener('click', async () => {
        const confirmed = await showConfirm({
          title: 'Leave Group Chat',
          message: `Leave "${currentGroup.name}"? You will stop receiving messages from this group.`,
          confirmLabel: 'Leave Group',
          danger: true
        });
        if (!confirmed) return;
        try {
          await groupsApi.leave(currentGroup._id);
          state.groups = state.groups.filter((g) => g._id !== currentGroup._id);
          if (state.selectedChat?.groupId === currentGroup._id) {
            state.selectedChat = null;
            state.mobileChatOpen = false;
            updateShellClasses();
            updateChatViewOnly();
          }
          updateSidebarList();
          updateMobileTabViews();
          showToast('You left the group.', 'info');
        } catch (err) {
          showToast(err.message || 'Could not leave group.', 'error');
        }
      });
    }
  });
}

function openTemporaryRoomTarget({ roomId, inviteToken, code } = {}) {
  const token = inviteToken || (roomId ? getStoredInviteToken(roomId) : '');
  if (token) {
    navigateHash(`#/temp/${encodeURIComponent(token)}`);
    return;
  }
  if (code) {
    navigateHash(`#/temp-code/${encodeURIComponent(code)}`);
    return;
  }
  if (roomId) {
    navigateHash(`#/temp-room/${encodeURIComponent(roomId)}`);
  }
}

function updateSidebarTempButton() {
  const btn = rootEl?.querySelector('#open-temp-dashboard-btn');
  if (!btn) return;
  const activeCount = (state.temporaryRooms || []).length;
  btn.classList.toggle('is-active', !state.selectedChat && state.workspaceView === 'temporary');
  const countEl = btn.querySelector('.sidebar-temp-count');
  if (countEl) {
    countEl.textContent = `${activeCount} Active`;
    countEl.style.display = activeCount > 0 ? 'inline-flex' : 'none';
  }
}

function renderTemporaryDashboardInto(container) {
  if (!container) return;
  renderTemporaryDashboard(container, {
    onOpenRoom: openTemporaryRoomTarget,
    onStateChanged: () => {
      updateSidebarTempButton();
      refreshVisibleTemporaryDashboards();
    }
  });
}

function refreshVisibleTemporaryDashboards() {
  if (!rootEl) return;
  if (!state.selectedChat && state.workspaceView === 'temporary') {
    const stage = rootEl.querySelector('#chat-stage');
    if (stage) renderTemporaryDashboardInto(stage);
  }
  if (state.mobileTab === 'temp') {
    const mobileTemp = rootEl.querySelector('#mobile-temp-view');
    if (mobileTemp) renderTemporaryDashboardInto(mobileTemp);
  }
}

function openTemporaryDashboard() {
  stopVoiceInput();
  state.selectedChat = null;
  state.workspaceView = 'temporary';
  state.mobileChatOpen = false;
  if (window.innerWidth < 768) {
    state.mobileTab = 'temp';
    renderWorkspace();
    return;
  }
  updateShellClasses();
  updateSidebarList();
  updateSidebarTempButton();
  updateChatViewOnly();
}

function selectConversation(contact) {
  if (!contact) return;
  stopVoiceInput();
  const roomId = getRoomIdForContact(contact);
  state.workspaceView = 'chats';
  state.selectedChat = contact;
  state.openMessageMenuId = null;
  state.openReactionPickerMsgId = null;
  state.openHeaderMenu = false;
  state.emojiPickerOpen = false;
  state.smartRepliesOpen = false;
  state.replyingTo = null;
  state.editingMessage = null;
  state.searchOpen = false;
  state.searchResults = null;
  state.mobileChatOpen = window.innerWidth < 768;
  if (roomId) {
    state.unreadByRoom[roomId] = 0;
    socket?.emit('join_room', roomId);
  }
  updateShellClasses();
  updateSidebarList();
  updateSidebarTempButton();
  updateChatViewOnly();
  if (roomId) {
    fetchRoomHistory(roomId);
  }
}

function exitMobileChat() {
  stopVoiceInput();
  state.mobileChatOpen = false;
  state.emojiPickerOpen = false;
  state.openMessageMenuId = null;
  state.openReactionPickerMsgId = null;
  state.openHeaderMenu = false;
  state.searchOpen = false;
  updateShellClasses();
  updateSidebarList();
}

function updateShellClasses() {
  const shell = rootEl?.querySelector('#app-shell');
  if (!shell) return;
  shell.setAttribute('data-mobile-tab', state.mobileTab);
  shell.classList.toggle('is-mobile-chat-open', Boolean(state.mobileChatOpen && state.selectedChat));
}

function updateConnectionBanner() {
  // Status is surfaced via actionable errors/toasts when disconnected
}

function buildConversationListMarkup() {
  const query = state.searchQuery.trim().toLowerCase();
  const contacts = getAllContacts().filter((c) => {
    if (!query) return true;
    return (c.name || '').toLowerCase().includes(query) || (c.email || '').toLowerCase().includes(query);
  });

  if (contacts.length === 0) {
    return `
      <div class="empty-state" style="padding:28px 14px;">
        <div class="empty-state-icon">${icon('search')}</div>
        <div class="empty-state-title">No conversations found</div>
        <p class="empty-state-desc">Try a different search or add a friend by email.</p>
      </div>
    `;
  }

  return contacts.map((contact) => {
    const roomId = getRoomIdForContact(contact);
    const isSelected = state.selectedChat?._id === contact._id;
    const isGlobal = contact._id === 'global';
    const isGroup = Boolean(contact.isGroup);
    const online = isContactOnline(contact);
    const last = state.lastMessageByRoom[roomId];
    const unread = state.unreadByRoom[roomId] || 0;
    const typing = state.typingUsersByRoom[roomId];

    const defaultRoleText = isGlobal
      ? 'Public Channel'
      : isGroup
        ? `${(contact.members || []).length} members`
        : 'Tap to message';

    const previewText = typing
      ? (isGroup || isGlobal ? `${typing.userName || 'Someone'} is typing...` : 'Typing...')
      : last?.text
        ? ((isGroup || isGlobal) && last.senderName ? `${last.senderName}: ${last.text}` : last.text)
        : defaultRoleText;

    return `
      <button
        type="button"
        class="conversation-item ${isSelected ? 'is-selected' : ''} ${isGlobal ? 'is-public-channel' : 'is-private-chat'}"
        data-contact-id="${escapeHtml(contact._id)}"
      >
        ${renderAvatar(contact.name, contact.avatar, {
          showStatus: !isGlobal,
          isOnline: online,
          isGlobal,
          isGroup
        })}
        <div class="conversation-meta">
          <div class="conversation-top">
            <span class="conversation-name">${escapeHtml(contact.name)}</span>
            ${last?.time ? `<span class="conversation-time">${escapeHtml(last.time)}</span>` : ''}
          </div>
          <div class="conversation-bottom">
            <span class="conversation-preview ${typing ? 'is-typing' : ''}">${escapeHtml(previewText)}</span>
            ${unread > 0 ? `<span class="badge-count">${unread > 99 ? '99+' : unread}</span>` : ''}
          </div>
        </div>
      </button>
    `;
  }).join('');
}

function updateSidebarList() {
  const listEl = rootEl?.querySelector('#conversation-list');
  const countEl = rootEl?.querySelector('#sidebar-conv-count');
  const all = getAllContacts();
  if (countEl) countEl.textContent = String(all.length);
  if (!listEl) return;
  listEl.innerHTML = buildConversationListMarkup();
  const contactsMap = new Map(all.map((c) => [c._id, c]));
  listEl.querySelectorAll('[data-contact-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const contact = contactsMap.get(btn.getAttribute('data-contact-id'));
      if (contact) selectConversation(contact);
    });
  });
}

function updateChatHeader() {
  const headerEl = rootEl?.querySelector('#chat-header');
  if (!headerEl || !state.selectedChat) return;
  const contact = state.selectedChat;
  const roomId = getCurrentRoomId();
  const isGlobal = contact._id === 'global';
  const isGroup = Boolean(contact.isGroup);
  const online = isContactOnline(contact);
  const typing = roomId ? state.typingUsersByRoom[roomId] : null;

  const groupOnlineCount = isGroup
    ? (contact.members || []).filter((m) => m._id !== state.myId && state.onlineUserIds.includes(m._id)).length
    : 0;

  const statusText = typing
    ? `${typing.userName || 'Contact'} is typing...`
    : isGlobal
      ? 'Public channel'
      : isGroup
        ? `${(contact.members || []).length} members${groupOnlineCount > 0 ? ` • ${groupOnlineCount} online` : ''}`
        : online
          ? 'Online now'
          : 'Offline';

  headerEl.innerHTML = `
    <div class="chat-header-left">
      <button type="button" class="back-btn" id="mobile-back-btn" aria-label="Back to chats">
        ${icon('arrowLeft')}
      </button>
      ${renderAvatar(contact.name, contact.avatar, {
        showStatus: !isGlobal,
        isOnline: online,
        isGlobal,
        isGroup
      })}
      <div class="chat-peer-info">
        <h2 class="chat-peer-name">${escapeHtml(contact.name)}</h2>
        <div class="chat-peer-status ${typing ? 'is-typing' : online && !isGlobal ? 'is-online' : ''}">
          ${online && !isGlobal ? '<span class="inline-status-dot"></span>' : ''}
          <span>${escapeHtml(statusText)}</span>
        </div>
      </div>
    </div>

    <div class="chat-header-actions">
      <button
        type="button"
        class="icon-btn ${state.searchOpen ? 'is-active' : ''}"
        id="chat-search-toggle-btn"
        title="Search messages"
        aria-label="Search messages"
      >
        ${renderPngIcon('search.png', 'composer-icon-mono')}
      </button>

      <button type="button" class="btn btn-coral-soft btn-ai-summary" id="ai-summarize-btn" title="Summarize conversation">
        <img src="./assets/ai-summary.png" alt="" class="btn-ai-summary-icon" aria-hidden="true" />
        <span class="btn-label">AI Summary</span>
      </button>

      <button type="button" class="icon-btn" id="chat-menu-btn" aria-label="Conversation options">
        ${renderPngIcon('options.png', 'composer-icon-mono')}
      </button>

      ${state.openHeaderMenu ? `
        <div class="dropdown-menu" role="menu">
          ${isGroup ? `
            <button type="button" class="dropdown-item" id="menu-group-info">
              ${icon('users')}
              <span>Group info &amp; members</span>
            </button>
          ` : ''}
          <button type="button" class="dropdown-item" id="menu-pinned-messages">
            ${icon('pin')}
            <span>Pinned messages</span>
          </button>
          <button type="button" class="dropdown-item" id="menu-saved-messages">
            ${icon('bookmark')}
            <span>Saved messages</span>
          </button>
          <button type="button" class="dropdown-item" id="menu-refresh-chat">
            ${icon('refresh')}
            <span>Refresh messages</span>
          </button>
          <button type="button" class="dropdown-item is-danger" id="menu-clear-chat">
            ${icon('trash')}
            <span>Clear chat</span>
          </button>
        </div>
      ` : ''}
    </div>
  `;

  headerEl.querySelector('#mobile-back-btn')?.addEventListener('click', exitMobileChat);
  headerEl.querySelector('#chat-search-toggle-btn')?.addEventListener('click', () => {
    state.searchOpen = !state.searchOpen;
    if (!state.searchOpen) {
      state.searchResults = null;
    }
    updateChatHeader();
    updateChatSearchPanel();
  });
  headerEl.querySelector('#ai-summarize-btn')?.addEventListener('click', () => {
    const rId = getCurrentRoomId();
    if (rId) openSummaryModal(rId, contact.name);
  });
  headerEl.querySelector('#chat-menu-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    state.openHeaderMenu = !state.openHeaderMenu;
    updateChatHeader();
  });
  headerEl.querySelector('#menu-group-info')?.addEventListener('click', () => {
    state.openHeaderMenu = false;
    updateChatHeader();
    openGroupInfoModal(contact);
  });
  headerEl.querySelector('#menu-pinned-messages')?.addEventListener('click', () => {
    state.openHeaderMenu = false;
    updateChatHeader();
    const rId = getCurrentRoomId();
    if (rId) openPinnedMessagesModal(rId);
  });
  headerEl.querySelector('#menu-saved-messages')?.addEventListener('click', () => {
    state.openHeaderMenu = false;
    updateChatHeader();
    openSavedMessagesModal();
  });
  headerEl.querySelector('#menu-refresh-chat')?.addEventListener('click', () => {
    state.openHeaderMenu = false;
    updateChatHeader();
    const rId = getCurrentRoomId();
    if (rId) fetchRoomHistory(rId);
  });
  headerEl.querySelector('#menu-clear-chat')?.addEventListener('click', async () => {
    state.openHeaderMenu = false;
    updateChatHeader();
    const rId = getCurrentRoomId();
    if (!rId) return;
    const confirmed = await showConfirm({
      title: 'Clear Conversation',
      message: `Delete all messages in "${contact.name}" for everyone? This cannot be undone.`,
      confirmLabel: 'Clear Chat',
      danger: true
    });
    if (!confirmed) return;
    socket?.emit('clear_chat', rId);
    state.messagesByRoom[rId] = [];
    delete state.lastMessageByRoom[rId];
    updateChatMessages();
    updateSidebarList();
    showToast('Conversation cleared.', 'info');
  });
}

let highlightTimer = null;

function jumpToMessage(messageId) {
  if (!messageId) return;
  const scrollEl = rootEl?.querySelector('#messages-scroll');
  const row = scrollEl?.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
  if (!row) {
    showToast('Original message is not in the loaded view.', 'info');
    return;
  }
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  state.highlightedMsgId = messageId;
  row.classList.add('is-highlighted');
  clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => {
    state.highlightedMsgId = null;
    row.classList.remove('is-highlighted');
  }, 1800);
}

function openForwardModal(msg) {
  const contacts = getAllContacts();
  const selectedRooms = new Set();
  let filterText = '';

  const previewText = msg.text?.trim()
    ? msg.text.trim().slice(0, 110)
    : (msg.fileName || 'Shared media');

  openModal({
    title: 'Forward Message',
    iconName: 'forward',
    bodyHtml: `
      <form id="forward-msg-form" style="display:flex;flex-direction:column;gap:12px;">
        <div style="padding:10px 12px;background:var(--bg-main);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:13px;color:var(--text-secondary);">
          ${escapeHtml(previewText)}
        </div>
        <div class="input-wrap">
          <span class="input-icon">${icon('search')}</span>
          <input type="search" id="forward-filter-input" class="text-input has-left-icon" placeholder="Search chats..." />
        </div>
        <div class="member-checklist" id="forward-target-list"></div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:4px;">
          <span class="badge-pill is-sage" id="forward-selected-count">0 selected</span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-secondary" data-fwd-cancel>Cancel</button>
            <button type="submit" class="btn btn-primary" id="forward-submit-btn">Forward</button>
          </div>
        </div>
      </form>
    `,
    onMount: (card) => {
      const listEl = card.querySelector('#forward-target-list');
      const countEl = card.querySelector('#forward-selected-count');

      const renderTargets = () => {
        if (!listEl) return;
        const q = filterText.trim().toLowerCase();
        const filtered = contacts.filter((c) => !q || (c.name || '').toLowerCase().includes(q));
        listEl.innerHTML = filtered.map((c) => {
          const rId = getRoomIdForContact(c);
          const checked = selectedRooms.has(rId);
          return `
            <label class="member-check-row ${checked ? 'is-checked' : ''}">
              <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                ${renderAvatar(c.name, c.avatar, {
                  sizeClass: 'avatar-sm',
                  isGlobal: c._id === 'global',
                  isGroup: Boolean(c.isGroup)
                })}
                <div style="min-width:0;">
                  <div style="font-family:var(--font-heading);font-weight:600;color:var(--text-heading);">${escapeHtml(c.name)}</div>
                  <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(c.role || 'Chat')}</div>
                </div>
              </div>
              <input type="checkbox" class="member-check-box" value="${escapeHtml(rId)}" ${checked ? 'checked' : ''} />
            </label>
          `;
        }).join('');

        listEl.querySelectorAll('.member-check-box').forEach((cb) => {
          cb.addEventListener('change', () => {
            if (cb.checked) selectedRooms.add(cb.value);
            else selectedRooms.delete(cb.value);
            cb.closest('.member-check-row')?.classList.toggle('is-checked', cb.checked);
            if (countEl) countEl.textContent = `${selectedRooms.size} selected`;
          });
        });
      };

      renderTargets();
      card.querySelector('#forward-filter-input')?.addEventListener('input', (e) => {
        filterText = e.target.value;
        renderTargets();
      });
      card.querySelector('[data-fwd-cancel]')?.addEventListener('click', closeModal);
      card.querySelector('#forward-msg-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (selectedRooms.size === 0) {
          showToast('Select at least one conversation.', 'info');
          return;
        }
        const submitBtn = card.querySelector('#forward-submit-btn');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const res = await messagesApi.forward({
            messageId: msg.id,
            targetChatIds: Array.from(selectedRooms)
          });
          for (const fwd of res?.forwardedMessages || []) {
            appendMessageUnique(fwd.chatId, fwd);
          }
          closeModal();
          updateSidebarList();
          if (selectedRooms.has(getCurrentRoomId())) {
            updateChatMessages();
            scrollMessagesToBottom(rootEl?.querySelector('#messages-scroll'));
          }
          showToast(`Forwarded to ${selectedRooms.size} conversation${selectedRooms.size > 1 ? 's' : ''}.`, 'success');
        } catch (err) {
          showToast(err.message || 'Could not forward message.', 'error');
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  });
}

function openPinnedMessagesModal(roomId) {
  const pinned = (state.messagesByRoom[roomId] || []).filter((m) => m.isPinned).reverse();
  openModal({
    title: `Pinned Messages (${pinned.length})`,
    iconName: 'pin',
    bodyHtml: pinned.length === 0
      ? `
        <div class="empty-state" style="padding:20px 8px;">
          <div class="empty-state-icon">${icon('pin')}</div>
          <div class="empty-state-title">No pinned messages</div>
          <p class="empty-state-desc">Pin important messages from any message menu to keep them easy to find here.</p>
        </div>
      `
      : `
        <div class="request-list">
          ${pinned.map((m) => `
            <div class="request-card" style="align-items:flex-start;">
              <div style="min-width:0;flex:1;">
                <div style="font-size:12px;font-weight:600;color:var(--brand-text);">
                  ${escapeHtml(m.senderName || 'Participant')} • ${escapeHtml(m.time || '')}
                </div>
                <div style="font-size:13.5px;color:var(--text-main);margin-top:3px;word-break:break-word;">
                  ${escapeHtml(m.text?.trim() || m.fileName || 'Attachment')}
                </div>
              </div>
              <div class="request-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-pin-jump="${escapeHtml(m.id)}">Jump</button>
                <button type="button" class="btn btn-ghost btn-sm" data-pin-remove="${escapeHtml(m.id)}" title="Unpin">${icon('x')}</button>
              </div>
            </div>
          `).join('')}
        </div>
      `,
    onMount: (card) => {
      card.querySelectorAll('[data-pin-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-pin-jump');
          closeModal();
          jumpToMessage(id);
        });
      });
      card.querySelectorAll('[data-pin-remove]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-pin-remove');
          await handleTogglePin({ id, chatId: roomId });
          openPinnedMessagesModal(roomId);
        });
      });
    }
  });
}

async function openSavedMessagesModal() {
  const card = openModal({
    title: 'Saved Messages',
    iconName: 'bookmark',
    size: 'lg',
    bodyHtml: `
      <div id="saved-messages-body" style="display:flex;flex-direction:column;gap:10px;">
        <div class="skeleton" style="height:58px;"></div>
        <div class="skeleton" style="height:58px;"></div>
      </div>
    `
  });
  if (!card) return;

  const bodyEl = card.querySelector('#saved-messages-body');
  const contactsByRoom = new Map(getAllContacts().map((c) => [getRoomIdForContact(c), c]));

  try {
    const savedList = await messagesApi.getSavedList();
    if (!bodyEl) return;

    if (!Array.isArray(savedList) || savedList.length === 0) {
      bodyEl.innerHTML = `
        <div class="empty-state" style="padding:20px 8px;">
          <div class="empty-state-icon">${icon('bookmark')}</div>
          <div class="empty-state-title">No saved messages yet</div>
          <p class="empty-state-desc">Bookmark messages from the message action menu to review them here anytime.</p>
        </div>
      `;
      return;
    }

    bodyEl.innerHTML = savedList.map((m) => {
      const chatContact = contactsByRoom.get(m.chatId);
      const chatLabel = chatContact?.name || 'Conversation';
      return `
        <div class="request-card" style="align-items:flex-start;" data-saved-row="${escapeHtml(m.id)}">
          <div style="min-width:0;flex:1;">
            <div style="font-size:12px;font-weight:600;color:var(--success-text);">
              ${escapeHtml(chatLabel)} • ${escapeHtml(m.senderName || 'Participant')} (${escapeHtml(m.time || '')})
            </div>
            <div style="font-size:13.5px;color:var(--text-main);margin-top:4px;word-break:break-word;">
              ${escapeHtml(m.text?.trim() || m.fileName || 'Attachment')}
            </div>
          </div>
          <div class="request-actions">
            ${chatContact ? `<button type="button" class="btn btn-secondary btn-sm" data-saved-open="${escapeHtml(m.chatId)}" data-saved-msg="${escapeHtml(m.id)}">View</button>` : ''}
            <button type="button" class="btn btn-ghost btn-sm" data-saved-unsave="${escapeHtml(m.id)}" title="Remove from saved">${icon('x')}</button>
          </div>
        </div>
      `;
    }).join('');

    bodyEl.querySelectorAll('[data-saved-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chatId = btn.getAttribute('data-saved-open');
        const msgId = btn.getAttribute('data-saved-msg');
        const contact = contactsByRoom.get(chatId);
        closeModal();
        if (contact) {
          state.mobileTab = 'chats';
          selectConversation(contact);
          setTimeout(() => jumpToMessage(msgId), 350);
        }
      });
    });

    bodyEl.querySelectorAll('[data-saved-unsave]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const msgId = btn.getAttribute('data-saved-unsave');
        await handleToggleSave({ id: msgId });
        btn.closest('[data-saved-row]')?.remove();
        if (bodyEl.children.length === 0) {
          openSavedMessagesModal();
        }
      });
    });
  } catch (err) {
    if (bodyEl) {
      bodyEl.innerHTML = `<p class="empty-state-desc">${escapeHtml(err.message || 'Unable to load saved messages.')}</p>`;
    }
  }
}

async function handleToggleReact(msg, emoji) {
  if (!msg?.id || !emoji) return;
  try {
    const res = await messagesApi.react(msg.id, emoji);
    const rId = res.chatId || msg.chatId || getCurrentRoomId();
    if (rId && Array.isArray(state.messagesByRoom[rId])) {
      state.messagesByRoom[rId] = state.messagesByRoom[rId].map((m) =>
        m.id === msg.id ? { ...m, reactions: res.reactions } : m
      );
      updateChatMessages();
    }
  } catch (err) {
    showToast(err.message || 'Unable to update reaction.', 'error');
  }
}

async function handleTogglePin(msg) {
  if (!msg?.id) return;
  try {
    const res = await messagesApi.pin(msg.id);
    const rId = res.chatId || msg.chatId || getCurrentRoomId();
    if (rId && Array.isArray(state.messagesByRoom[rId])) {
      state.messagesByRoom[rId] = state.messagesByRoom[rId].map((m) =>
        m.id === msg.id ? { ...m, isPinned: res.isPinned, pinnedBy: res.pinnedBy, pinnedAt: res.pinnedAt } : m
      );
      updatePinnedBanner();
      updateChatMessages();
    }
    showToast(res.isPinned ? 'Message pinned.' : 'Message unpinned.', 'info', 2200);
  } catch (err) {
    showToast(err.message || 'Unable to update pin.', 'error');
  }
}

async function handleToggleSave(msg) {
  if (!msg?.id) return;
  try {
    const res = await messagesApi.save(msg.id);
    const rId = res.chatId || msg.chatId || getCurrentRoomId();
    if (rId && Array.isArray(state.messagesByRoom[rId])) {
      state.messagesByRoom[rId] = state.messagesByRoom[rId].map((m) =>
        m.id === msg.id ? { ...m, savedBy: res.savedBy } : m
      );
      updateChatMessages();
    }
    showToast(res.saved ? 'Message saved to bookmarks.' : 'Removed from saved messages.', 'info', 2200);
  } catch (err) {
    showToast(err.message || 'Unable to save message.', 'error');
  }
}

function updatePinnedBanner() {
  const host = rootEl?.querySelector('#pinned-banner-host');
  const roomId = getCurrentRoomId();
  if (!host || !roomId) return;
  const pinned = (state.messagesByRoom[roomId] || []).filter((m) => m.isPinned);
  if (pinned.length === 0) {
    host.innerHTML = '';
    return;
  }
  const latest = pinned[pinned.length - 1];
  const snippet = latest.text?.trim() || latest.fileName || 'Attachment';
  host.innerHTML = `
    <div class="pinned-banner">
      <button type="button" class="pinned-banner-main" id="pinned-jump-btn" title="Jump to pinned message">
        <span class="pinned-banner-icon">${icon('pin')}</span>
        <div class="pinned-banner-text">
          <div class="pinned-banner-label">Pinned Message ${pinned.length > 1 ? `(${pinned.length})` : ''}</div>
          <div class="pinned-banner-snippet">${escapeHtml(latest.senderName || 'Participant')}: ${escapeHtml(snippet)}</div>
        </div>
      </button>
      <button type="button" class="btn btn-secondary btn-sm" id="pinned-view-all-btn">
        ${pinned.length > 1 ? `All (${pinned.length})` : 'Manage'}
      </button>
    </div>
  `;
  host.querySelector('#pinned-jump-btn')?.addEventListener('click', () => jumpToMessage(latest.id));
  host.querySelector('#pinned-view-all-btn')?.addEventListener('click', () => openPinnedMessagesModal(roomId));
}

async function runInChatSearch() {
  const roomId = getCurrentRoomId();
  if (!roomId) return;
  state.searchLoading = true;
  renderSearchResultsOnly();
  try {
    const results = await messagesApi.search(roomId, {
      q: state.searchQueryInChat,
      filter: state.searchFilter,
      dateFrom: state.searchDateFrom,
      dateTo: state.searchDateTo
    });
    state.searchResults = Array.isArray(results) ? results : [];
  } catch (err) {
    showToast(err.message || 'Search failed.', 'error');
    state.searchResults = [];
  } finally {
    state.searchLoading = false;
    renderSearchResultsOnly();
  }
}

function renderSearchResultsOnly() {
  const resultsEl = rootEl?.querySelector('#chat-search-results');
  if (!resultsEl) return;

  if (state.searchLoading) {
    resultsEl.innerHTML = '<div class="skeleton" style="height:44px;"></div>';
    return;
  }
  if (!Array.isArray(state.searchResults)) {
    resultsEl.innerHTML = '';
    return;
  }
  if (state.searchResults.length === 0) {
    resultsEl.innerHTML = '<p class="empty-state-desc" style="padding:8px 4px;">No matching messages found.</p>';
    return;
  }

  resultsEl.innerHTML = state.searchResults.map((m) => `
    <button type="button" class="search-result-card" data-search-jump="${escapeHtml(m.id)}">
      <div class="search-result-meta">
        <strong>${escapeHtml(m.senderName || 'Participant')}</strong>
        <span>${escapeHtml(m.time || '')}</span>
      </div>
      <div class="search-result-text">${escapeHtml(m.text?.trim() || m.fileName || 'Attachment')}</div>
    </button>
  `).join('');

  resultsEl.querySelectorAll('[data-search-jump]').forEach((btn) => {
    btn.addEventListener('click', () => jumpToMessage(btn.getAttribute('data-search-jump')));
  });
}

function updateChatSearchPanel() {
  const host = rootEl?.querySelector('#chat-search-host');
  if (!host) return;
  if (!state.searchOpen) {
    host.innerHTML = '';
    return;
  }

  const filters = [
    { id: 'all', label: 'All' },
    { id: 'media', label: 'Media & Files' },
    { id: 'links', label: 'Links' },
    { id: 'mine', label: 'From Me' },
    { id: 'others', label: 'From Others' },
    { id: 'pinned', label: 'Pinned' },
    { id: 'saved', label: 'Saved' }
  ];

  host.innerHTML = `
    <div class="chat-search-panel" aria-label="Search conversation messages">
      <form class="chat-search-top" id="chat-search-form">
        <div class="input-wrap" style="flex:1;min-width:0;">
          <span class="input-icon">${icon('search')}</span>
          <input
            type="search"
            id="chat-search-input"
            class="text-input has-left-icon"
            style="min-height:38px;font-size:13.5px;"
            placeholder="Search text, sender, or filename..."
            value="${escapeHtml(state.searchQueryInChat)}"
          />
        </div>
        <button type="submit" class="btn btn-primary btn-sm" style="min-height:38px;">Find</button>
        <button type="button" class="icon-btn" id="chat-search-close-btn" aria-label="Close search" style="width:38px;height:38px;min-width:38px;min-height:38px;">
          ${icon('x')}
        </button>
      </form>

      <div class="search-filter-chips">
        ${filters.map((f) => `
          <button
            type="button"
            class="search-filter-chip ${state.searchFilter === f.id ? 'is-active' : ''}"
            data-search-filter="${f.id}"
          >${escapeHtml(f.label)}</button>
        `).join('')}
      </div>

      <div class="chat-search-dates">
        <label>From <input type="date" id="search-date-from" class="text-input chat-search-date-input" value="${escapeHtml(state.searchDateFrom)}" /></label>
        <label>To <input type="date" id="search-date-to" class="text-input chat-search-date-input" value="${escapeHtml(state.searchDateTo)}" /></label>
      </div>

      <div class="search-results-list" id="chat-search-results"></div>
    </div>
  `;

  renderSearchResultsOnly();

  const inputEl = host.querySelector('#chat-search-input');
  inputEl?.focus();

  host.querySelector('#chat-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    state.searchQueryInChat = inputEl?.value || '';
    runInChatSearch();
  });

  host.querySelector('#chat-search-close-btn')?.addEventListener('click', () => {
    state.searchOpen = false;
    state.searchResults = null;
    updateChatHeader();
    updateChatSearchPanel();
  });

  host.querySelectorAll('[data-search-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.searchFilter = chip.getAttribute('data-search-filter');
      state.searchQueryInChat = inputEl?.value || '';
      host.querySelectorAll('[data-search-filter]').forEach((c) => {
        c.classList.toggle('is-active', c.getAttribute('data-search-filter') === state.searchFilter);
      });
      runInChatSearch();
    });
  });

  host.querySelector('#search-date-from')?.addEventListener('change', (e) => {
    state.searchDateFrom = e.target.value;
    runInChatSearch();
  });

  host.querySelector('#search-date-to')?.addEventListener('change', (e) => {
    state.searchDateTo = e.target.value;
    runInChatSearch();
  });
}

function syncRoomDraft(roomId, value) {
  if (roomId && !state.editingMessage) {
    state.draftByRoom[roomId] = value;
  }
}

function updateComposerContextHost() {
  const host = rootEl?.querySelector('#composer-context-host');
  const sendBtn = rootEl?.querySelector('#composer-send-btn');
  if (!host) return;

  if (state.editingMessage) {
    if (sendBtn) {
      sendBtn.innerHTML = icon('check');
      sendBtn.setAttribute('aria-label', 'Save edited message');
    }
    host.innerHTML = `
      <div class="composer-context-bar is-editing">
        <div class="composer-context-info">
          <div class="composer-context-title">${icon('edit')} <span>Editing message</span></div>
          <div class="composer-context-preview">${escapeHtml(state.editingMessage.text)}</div>
        </div>
        <button type="button" class="icon-btn" id="cancel-context-btn" aria-label="Cancel edit" style="width:32px;height:32px;min-width:32px;min-height:32px;">
          ${icon('x')}
        </button>
      </div>
    `;
    host.querySelector('#cancel-context-btn')?.addEventListener('click', () => {
      state.editingMessage = null;
      const textarea = rootEl?.querySelector('#composer-textarea');
      if (textarea) {
        textarea.value = state.draftByRoom[getCurrentRoomId()] || '';
        autoResizeTextarea(textarea);
      }
      updateComposerContextHost();
      updateSmartRepliesAndAttachments();
    });
    return;
  }

  if (sendBtn) {
    sendBtn.innerHTML = renderPngIcon('send.png', 'composer-send-icon');
    sendBtn.setAttribute('aria-label', 'Send message');
  }

  if (state.replyingTo) {
    const snippet = state.replyingTo.text?.trim() || state.replyingTo.fileName || 'Attachment';
    host.innerHTML = `
      <div class="composer-context-bar">
        <div class="composer-context-info">
          <div class="composer-context-title">${icon('reply')} <span>Replying to ${escapeHtml(state.replyingTo.senderName || 'Participant')}</span></div>
          <div class="composer-context-preview">${escapeHtml(snippet)}</div>
        </div>
        <button type="button" class="icon-btn" id="cancel-context-btn" aria-label="Cancel reply" style="width:32px;height:32px;min-width:32px;min-height:32px;">
          ${icon('x')}
        </button>
      </div>
    `;
    host.querySelector('#cancel-context-btn')?.addEventListener('click', () => {
      state.replyingTo = null;
      updateComposerContextHost();
    });
    return;
  }

  host.innerHTML = '';
}

function updateChatMessages() {
  const scrollEl = rootEl?.querySelector('#messages-scroll');
  const roomId = getCurrentRoomId();
  if (!scrollEl || !state.selectedChat || !roomId) return;

  renderMessageStream(scrollEl, {
    messages: state.messagesByRoom[roomId] || [],
    selectedChat: state.selectedChat,
    isLoading: state.loadingMessages,
    typingUser: state.typingUsersByRoom[roomId] || null,
    onReplyMessage: (msg) => {
      if (state.editingMessage) {
        state.editingMessage = null;
        const textarea = rootEl?.querySelector('#composer-textarea');
        if (textarea) {
          textarea.value = state.draftByRoom[roomId] || '';
          autoResizeTextarea(textarea);
        }
        updateSmartRepliesAndAttachments();
      }
      state.replyingTo = {
        id: msg.id,
        senderName: msg.senderName || state.selectedChat?.name || 'Participant',
        text: (msg.text || '').slice(0, 200),
        attachmentType: msg.attachmentType || null,
        fileName: msg.fileName || null
      };
      updateComposerContextHost();
      updateChatMessages();
      rootEl?.querySelector('#composer-textarea')?.focus();
    },
    onForwardMessage: openForwardModal,
    onEditMessage: (msg) => {
      state.replyingTo = null;
      state.editingMessage = { id: msg.id, chatId: roomId, text: msg.text || '' };
      const textarea = rootEl?.querySelector('#composer-textarea');
      if (textarea) {
        textarea.value = msg.text || '';
        autoResizeTextarea(textarea);
        textarea.focus();
      }
      updateComposerContextHost();
      updateSmartRepliesAndAttachments();
      updateChatMessages();
    },
    onReactMessage: handleToggleReact,
    onPinMessage: handleTogglePin,
    onSaveMessage: handleToggleSave,
    onTranslateMessage: (msg) => openTranslateModal(msg, roomId, updateChatMessages),
    onDeleteMessage: async (msg) => {
      const ok = await showConfirm({
        title: 'Delete Message',
        message: 'Remove this message from the conversation?',
        confirmLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      socket?.emit('delete_message', msg.id);
      state.messagesByRoom[roomId] = (state.messagesByRoom[roomId] || []).filter((m) => m.id !== msg.id);
      syncLastMessageForRoom(roomId);
      updatePinnedBanner();
      updateChatMessages();
      updateSidebarList();
    },
    onJumpToMessage: jumpToMessage,
    onRefreshState: updateChatMessages
  });
}

function updateSmartRepliesAndAttachments() {
  const roomId = getCurrentRoomId();
  const smartHost = rootEl?.querySelector('#smart-reply-host');
  const attachHost = rootEl?.querySelector('#attachment-preview-host');
  const textarea = rootEl?.querySelector('#composer-textarea');
  const smartBtn = rootEl?.querySelector('#smart-reply-btn');
  const sendBtn = rootEl?.querySelector('#composer-send-btn');

  if (smartBtn) {
    smartBtn.classList.toggle('is-active', Boolean(state.smartRepliesOpen));
  }

  if (smartHost) {
    smartHost.innerHTML = renderSmartReplyBarMarkup(roomId);
    smartHost.querySelector('[data-smart-close]')?.addEventListener('click', () => {
      state.smartRepliesOpen = false;
      updateSmartRepliesAndAttachments();
    });
    smartHost.querySelector('[data-smart-refresh]')?.addEventListener('click', () => {
      if (roomId) triggerSmartReplies(roomId, updateSmartRepliesAndAttachments);
    });
    smartHost.querySelectorAll('[data-smart-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-smart-pick'));
        const suggestions = state.smartRepliesByRoom[roomId]?.suggestions || [];
        const picked = suggestions[idx];
        if (!picked?.text || !textarea) return;
        textarea.value = picked.text;
        syncRoomDraft(roomId, picked.text);
        autoResizeTextarea(textarea);
        textarea.focus();
        state.smartRepliesOpen = false;
        updateSmartRepliesAndAttachments();
      });
    });
  }

  if (attachHost) {
    if (!state.selectedFile) {
      attachHost.innerHTML = '';
    } else {
      attachHost.innerHTML = `
        <div class="attachment-preview-bar">
          ${state.selectedFile.type === 'image'
            ? `<img src="${escapeHtml(state.selectedFile.data)}" alt="Preview" class="attachment-thumb" />`
            : `<div class="attachment-doc-badge">${icon('fileText')}</div>`}
          <div class="attachment-info">
            <div class="attachment-name">${escapeHtml(state.selectedFile.name)}</div>
            <div class="attachment-sub">Ready to send</div>
          </div>
          <button type="button" class="icon-btn" id="remove-attachment-btn" aria-label="Remove attachment" style="width:32px;height:32px;min-width:32px;min-height:32px;">
            ${icon('x')}
          </button>
        </div>
      `;
      attachHost.querySelector('#remove-attachment-btn')?.addEventListener('click', () => {
        state.selectedFile = null;
        updateSmartRepliesAndAttachments();
      });
    }
  }

  if (sendBtn && textarea) {
    sendBtn.disabled = !textarea.value.trim() && !state.selectedFile;
  }
}

function autoResizeTextarea(textarea) {
  if (!textarea) return;
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`;
}

function updateEmojiPickerHost() {
  const host = rootEl?.querySelector('#emoji-picker-host');
  const toggleBtn = rootEl?.querySelector('#emoji-toggle-btn');
  if (!host) return;
  toggleBtn?.classList.toggle('is-active', state.emojiPickerOpen);

  if (!state.emojiPickerOpen) {
    host.innerHTML = '';
    return;
  }

  renderEmojiPicker(host, {
    onSelect: (emoji) => {
      const textarea = rootEl?.querySelector('#composer-textarea');
      const roomId = getCurrentRoomId();
      if (!textarea) return;
      const start = textarea.selectionStart ?? textarea.value.length;
      const end = textarea.selectionEnd ?? textarea.value.length;
      const nextVal = textarea.value.slice(0, start) + emoji + textarea.value.slice(end);
      textarea.value = nextVal;
      syncRoomDraft(roomId, nextVal);
      const cursor = start + emoji.length;
      textarea.focus();
      textarea.setSelectionRange(cursor, cursor);
      autoResizeTextarea(textarea);
      updateSmartRepliesAndAttachments();
    },
    onClose: () => {
      state.emojiPickerOpen = false;
      updateEmojiPickerHost();
    }
  });
}

function updateVoiceStatusHost() {
  const host = rootEl?.querySelector('#voice-status-host');
  const micBtn = rootEl?.querySelector('#voice-input-btn');

  if (micBtn) {
    micBtn.classList.toggle('is-listening', isVoiceListening);
    const voiceIconFile = isVoiceListening ? 'mute.png' : 'microphone.png';
    const targetSrc = `./assets/${voiceIconFile}`;
    const existingImg = micBtn.querySelector('img.composer-png-icon');
    if (existingImg) {
      if (existingImg.getAttribute('src') !== targetSrc) {
        existingImg.setAttribute('src', targetSrc);
      }
    } else {
      micBtn.innerHTML = renderPngIcon(voiceIconFile, 'composer-icon-mono');
    }
    micBtn.setAttribute('aria-label', isVoiceListening ? 'Stop voice input' : 'Start voice input');
    micBtn.title = isVoiceListening ? 'Stop voice input' : 'Voice to text';
  }

  if (!host) return;
  if (!isVoiceListening) {
    host.innerHTML = '';
    return;
  }

  host.innerHTML = `
    <div class="voice-status-bar" role="status" aria-live="polite">
      <div class="voice-status-left">
        <span class="voice-dot" aria-hidden="true"></span>
        <span>Listening... Speak into your microphone</span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="stop-voice-btn">Stop</button>
    </div>
  `;
  host.querySelector('#stop-voice-btn')?.addEventListener('click', stopVoiceInput);
}

function stopVoiceInput() {
  isVoiceListening = false;
  if (speechRecognition) {
    const rec = speechRecognition;
    speechRecognition = null;
    try {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.stop();
    } catch {
      // Ignore already-stopped errors
    }
  }
  updateVoiceStatusHost();
}

function toggleVoiceInput() {
  if (isVoiceListening) {
    stopVoiceInput();
    return;
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showToast('Voice input requires Chrome, Edge, or Safari over HTTPS or localhost.', 'info');
    return;
  }

  const textarea = rootEl?.querySelector('#composer-textarea');
  const roomId = getCurrentRoomId();
  if (!textarea || !roomId) return;

  const existing = textarea.value;
  voiceBaseText = existing && !/\s$/.test(existing) ? `${existing} ` : existing;
  voiceFinalTranscript = '';

  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = navigator.language || 'en-US';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const piece = event.results[i][0]?.transcript || '';
      if (event.results[i].isFinal) {
        voiceFinalTranscript += piece;
      } else {
        interim += piece;
      }
    }
    const combined = `${voiceBaseText}${voiceFinalTranscript}${interim}`;
    textarea.value = combined;
    syncRoomDraft(roomId, combined);
    autoResizeTextarea(textarea);
    updateSmartRepliesAndAttachments();
    socket?.emit('typing', roomId);
    clearTimeout(typingStopTimer);
    typingStopTimer = setTimeout(() => socket?.emit('stop_typing', roomId), 1800);
  };

  recognition.onerror = (event) => {
    const code = event?.error || '';
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      showToast('Microphone permission denied. Please allow mic access in browser settings.', 'error');
    } else if (code === 'no-speech') {
      showToast('No speech detected. Please try again.', 'info');
    } else if (code !== 'aborted') {
      showToast('Voice input stopped due to an audio error.', 'error');
    }
    stopVoiceInput();
  };

  recognition.onend = () => {
    isVoiceListening = false;
    speechRecognition = null;
    updateVoiceStatusHost();
  };

  try {
    speechRecognition = recognition;
    isVoiceListening = true;
    updateVoiceStatusHost();
    recognition.start();
  } catch (err) {
    speechRecognition = null;
    isVoiceListening = false;
    updateVoiceStatusHost();
    showToast(err?.message || 'Unable to start voice recognition.', 'error');
  }
}

async function sendCurrentMessage() {
  stopVoiceInput();
  const textarea = rootEl?.querySelector('#composer-textarea');
  const roomId = getCurrentRoomId();
  if (!state.selectedChat || !roomId || !textarea) return;

  const text = textarea.value;

  // Handle message edit mode
  if (state.editingMessage) {
    const cleanEdited = text.trim();
    const editingId = state.editingMessage.id;
    if (!cleanEdited) {
      showToast('Edited message cannot be empty.', 'error');
      return;
    }
    try {
      const res = await messagesApi.edit(editingId, cleanEdited);
      state.messagesByRoom[roomId] = (state.messagesByRoom[roomId] || []).map((m) =>
        m.id === editingId ? { ...m, text: res.text, edited: true, editedAt: res.editedAt } : m
      );
      syncLastMessageForRoom(roomId);
      state.editingMessage = null;
      textarea.value = state.draftByRoom[roomId] || '';
      autoResizeTextarea(textarea);
      updateComposerContextHost();
      updateSmartRepliesAndAttachments();
      updatePinnedBanner();
      updateChatMessages();
      updateSidebarList();
      showToast('Message updated.', 'success', 2000);
    } catch (err) {
      showToast(err.message || 'Unable to edit message.', 'error');
    }
    return;
  }

  if (!text.trim() && !state.selectedFile) return;

  const replyPayload = state.replyingTo ? { ...state.replyingTo } : null;

  const newMsg = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text,
    sender: 'me',
    senderId: state.myId,
    senderEmail: state.myEmail,
    senderName: state.myName,
    chatId: roomId,
    createdAt: new Date().toISOString(),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    avatar: state.myProfilePic || '',
    attachment: state.selectedFile?.data || null,
    attachmentType: state.selectedFile?.type || null,
    fileName: state.selectedFile?.name || null,
    replyTo: replyPayload,
    reactions: [],
    savedBy: [],
    deliveredTo: [state.myId],
    readBy: [{ userId: state.myId, userName: state.myName }]
  };

  appendMessageUnique(roomId, newMsg);
  socket?.emit('send_message', { ...newMsg, sender: 'other' }, (ack) => {
    if (ack && !ack.ok) {
      showToast(ack.message || 'Message failed to deliver.', 'error');
      return;
    }
    if (ack?.message && Array.isArray(state.messagesByRoom[roomId])) {
      state.messagesByRoom[roomId] = state.messagesByRoom[roomId].map((m) =>
        m.id === newMsg.id ? { ...m, deliveredTo: ack.message.deliveredTo, readBy: ack.message.readBy } : m
      );
      if (getCurrentRoomId() === roomId) updateChatMessages();
    }
  });

  socket?.emit('stop_typing', roomId);
  clearTimeout(typingStopTimer);

  textarea.value = '';
  state.draftByRoom[roomId] = '';
  state.selectedFile = null;
  state.replyingTo = null;
  state.emojiPickerOpen = false;
  state.smartRepliesOpen = false;
  autoResizeTextarea(textarea);

  updateComposerContextHost();
  updateEmojiPickerHost();
  updateSmartRepliesAndAttachments();
  updateChatMessages();
  updateSidebarList();
  scrollMessagesToBottom(rootEl?.querySelector('#messages-scroll'));
}

function updateChatViewOnly() {
  const stage = rootEl?.querySelector('#chat-stage');
  if (!stage) return;

  if (!state.selectedChat) {
    if (state.workspaceView === 'temporary') {
      renderTemporaryDashboardInto(stage);
      return;
    }
    const friendsCount = (state.friends || []).length;
    const groupsCount = (state.groups || []).length;
    stage.innerHTML = `
      <div class="stage-welcome">
        <div class="stage-bento-welcome">
          <section class="stage-welcome-card" aria-label="Welcome dashboard">
            <div class="stage-welcome-head">
              <div class="stage-welcome-logo-wrap">
                <img src="./assets/logo_.png" alt="Candy Chat" class="stage-welcome-logo" />
              </div>
            </div>

            <div class="stage-welcome-body">
              <div class="stage-welcome-copy">
                <h2 class="stage-welcome-title">
                  Welcome back, <span class="font-editorial">${escapeHtml(state.myName)}</span>
                </h2>
                <p class="stage-welcome-desc">
                  Pick any conversation on the left, organize a private group chat with friends, spin up a self-destructing temporary room, or drop into the public Global Group.
                </p>
                <div class="stage-welcome-features">
                  <span class="badge-pill is-mint">${icon('users')} ${friendsCount} ${friendsCount === 1 ? 'Friend' : 'Friends'}</span>
                  <span class="badge-pill is-sky">${icon('messageSquare')} ${groupsCount} ${groupsCount === 1 ? 'Group' : 'Groups'}</span>
                </div>
              </div>

              <div class="stage-welcome-art-wrap" aria-hidden="true">
                <img src="./assets/welcome_back.png" alt="" class="stage-welcome-art" />
              </div>
            </div>
          </section>

          <button type="button" class="stage-action-tile is-mint-card" id="welcome-create-group">
            <div class="stage-tile-hero">
              <span class="stage-tile-icon">${icon('plus')}</span>
              <img src="./assets/group.png" alt="" class="stage-tile-art" aria-hidden="true" />
              <span class="stage-tile-arrow" aria-hidden="true">${icon('arrowRight')}</span>
            </div>
            <div class="stage-tile-body">
              <div class="stage-tile-title">New Group Chat</div>
              <div class="stage-tile-desc">Bring friends together in a private shared room.</div>
            </div>
          </button>

          <button type="button" class="stage-action-tile is-sky-card" id="welcome-open-global">
            <div class="stage-tile-hero">
              <span class="stage-tile-icon">${icon('globe')}</span>
              <img src="./assets/global.png" alt="" class="stage-tile-art" aria-hidden="true" />
              <span class="stage-tile-arrow" aria-hidden="true">${icon('arrowRight')}</span>
            </div>
            <div class="stage-tile-body">
              <div class="stage-tile-title">Open Global Group</div>
              <div class="stage-tile-desc">Join the public Candy Chat community channel.</div>
            </div>
          </button>

          <button type="button" class="stage-action-tile is-lavender-card" id="welcome-open-temp">
            <div class="stage-tile-hero">
              <span class="stage-tile-icon">${icon('clock')}</span>
              <span class="stage-tile-arrow" aria-hidden="true">${icon('arrowRight')}</span>
            </div>
            <div class="stage-tile-body">
              <div class="stage-tile-title">Temporary Chat</div>
              <div class="stage-tile-desc">Private 2-person ephemeral room deleted permanently after closing.</div>
            </div>
          </button>
        </div>
      </div>
    `;
    stage.querySelector('#welcome-create-group')?.addEventListener('click', openCreateGroupModal);
    stage.querySelector('#welcome-open-global')?.addEventListener('click', () => {
      const globalContact = getAllContacts()[0];
      if (globalContact) selectConversation(globalContact);
    });
    stage.querySelector('#welcome-open-temp')?.addEventListener('click', openTemporaryDashboard);
    return;
  }

  const roomId = getCurrentRoomId();
  const draft = roomId ? (state.draftByRoom[roomId] || '') : '';

  stage.innerHTML = `
    <header class="chat-header" id="chat-header"></header>
    <div id="pinned-banner-host"></div>
    <div id="chat-search-host"></div>
    <div class="messages-scroll" id="messages-scroll" role="log" aria-live="polite"></div>
    <div class="composer-area" id="composer-area">
      <div id="emoji-picker-host"></div>
      <div id="voice-status-host"></div>
      <div id="smart-reply-host"></div>
      <div id="composer-context-host"></div>
      <div id="attachment-preview-host"></div>
      <form class="composer-form" id="composer-form">
        <button type="button" class="icon-btn" id="emoji-toggle-btn" title="Insert emoji" aria-label="Open emoji picker">
          ${renderPngIcon('emoji.png', 'composer-icon-mono')}
        </button>
        <button type="button" class="icon-btn" id="attach-file-btn" title="Attach image or document" aria-label="Attach file">
          ${renderPngIcon('folder.png')}
        </button>
        <input type="file" id="attachment-file-input" accept="image/*,.pdf,.doc,.docx,.txt" class="sr-only" />
        <textarea
          id="composer-textarea"
          class="composer-textarea"
          rows="1"
          placeholder="Message ${escapeHtml(state.selectedChat.name)}..."
        >${escapeHtml(draft)}</textarea>
        <button type="button" class="icon-btn" id="voice-input-btn" title="Voice to text" aria-label="Start voice input">
          ${renderPngIcon(isVoiceListening ? 'mute.png' : 'microphone.png', 'composer-icon-mono')}
        </button>
        <button type="button" class="icon-btn" id="smart-reply-btn" title="Generate AI Smart Replies" aria-label="AI Smart Replies">
          <img src="./assets/smart-reply.png" alt="" class="smart-reply-icon" aria-hidden="true" />
        </button>
        <button type="submit" class="composer-send-btn" id="composer-send-btn" aria-label="Send message">
          ${renderPngIcon('send.png', 'composer-send-icon')}
        </button>
      </form>
    </div>
  `;

  updateChatHeader();
  updatePinnedBanner();
  updateChatSearchPanel();
  updateChatMessages();
  updateComposerContextHost();
  updateSmartRepliesAndAttachments();
  updateEmojiPickerHost();
  updateVoiceStatusHost();

  const textarea = stage.querySelector('#composer-textarea');
  const fileInput = stage.querySelector('#attachment-file-input');

  if (textarea) {
    autoResizeTextarea(textarea);
    textarea.addEventListener('input', () => {
      syncRoomDraft(getCurrentRoomId(), textarea.value);
      const rId = getCurrentRoomId();
      autoResizeTextarea(textarea);
      updateSmartRepliesAndAttachments();

      if (rId) {
        socket?.emit('typing', rId);
        clearTimeout(typingStopTimer);
        typingStopTimer = setTimeout(() => socket?.emit('stop_typing', rId), 1800);
      }
    });

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendCurrentMessage();
      }
    });
  }

  stage.querySelector('#composer-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendCurrentMessage();
  });

  stage.querySelector('#emoji-toggle-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    state.emojiPickerOpen = !state.emojiPickerOpen;
    updateEmojiPickerHost();
  });

  stage.querySelector('#attach-file-btn')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      showToast('Please select a file smaller than 15 MB.', 'error');
      fileInput.value = '';
      return;
    }
    const isImage = file.type.startsWith('image/');
    const reader = new FileReader();
    reader.onloadend = () => {
      state.selectedFile = {
        data: reader.result,
        type: isImage ? 'image' : 'document',
        name: file.name
      };
      updateSmartRepliesAndAttachments();
    };
    reader.readAsDataURL(file);
    fileInput.value = '';
  });

  stage.querySelector('#voice-input-btn')?.addEventListener('click', toggleVoiceInput);

  stage.querySelector('#smart-reply-btn')?.addEventListener('click', () => {
    const rId = getCurrentRoomId();
    if (rId) triggerSmartReplies(rId, updateSmartRepliesAndAttachments);
  });
}

function updateMobileTabViews() {
  const contactsView = rootEl?.querySelector('#mobile-contacts-view');
  const tempView = rootEl?.querySelector('#mobile-temp-view');
  const aiView = rootEl?.querySelector('#mobile-ai-view');
  const profileView = rootEl?.querySelector('#mobile-profile-view');

  if (contactsView) {
    const friendsList = state.friends || [];
    contactsView.innerHTML = `
      <header class="mobile-panel-header">
        <h2 class="mobile-panel-title">Contacts</h2>
        <button type="button" class="btn btn-sage btn-sm" id="mobile-create-group-btn" style="min-height:40px;">
          ${icon('plus')} New Group
        </button>
      </header>
      <div class="mobile-panel-scroll">
        <div class="mobile-card">
          <h3 style="font-size:14.5px;font-weight:600;">Add Friend by Email</h3>
          <form class="add-friend-form" id="mobile-add-friend-form">
            <input type="email" required id="mobile-add-friend-input" class="text-input add-friend-input" placeholder="friend@example.com" />
            <button type="submit" class="btn btn-primary add-friend-btn">${renderPngIcon('add-friend.png', '', 'add-friend-png-icon')} Add</button>
          </form>
        </div>

        ${state.friendRequests.length > 0 ? `
          <div class="mobile-card">
            <h3 style="font-size:14.5px;font-weight:600;">Pending Requests (${state.friendRequests.length})</h3>
            <div class="request-list">
              ${state.friendRequests.map((req) => `
                <div class="request-card">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;overflow:hidden;">
                    ${renderAvatar(req.name || 'Agent', req.avatar)}
                    <div style="min-width:0;flex:1;overflow:hidden;">
                      <div class="text-truncate" style="font-weight:600;color:var(--text-heading);">${escapeHtml(req.name || 'Agent')}</div>
                      <div class="text-truncate" style="font-size:12px;color:var(--text-secondary);">${escapeHtml(req.email)}</div>
                    </div>
                  </div>
                  <div class="request-actions">
                    <button type="button" class="btn btn-sage" style="min-height:44px;padding:0 12px;" data-mob-accept="${escapeHtml(req.email)}">${icon('check')}</button>
                    <button type="button" class="btn btn-ghost" style="min-height:44px;padding:0 10px;" data-mob-decline="${escapeHtml(req.email)}">${icon('x')}</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="mobile-card">
          <h3 style="font-size:14.5px;font-weight:600;">Your Friends</h3>
          ${friendsList.length === 0 ? `
            <p class="empty-state-desc">No friends added yet. Send a friend request above to start 1-on-1 chats.</p>
          ` : `
            <div class="request-list">
              ${friendsList.map((f) => {
                const online = isContactOnline(f);
                return `
                  <button type="button" class="request-card request-card-btn" data-mob-open-friend="${escapeHtml(f._id)}">
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;overflow:hidden;">
                      ${renderAvatar(f.name, f.avatar, { showStatus: true, isOnline: online })}
                      <div style="min-width:0;flex:1;overflow:hidden;">
                        <div class="text-truncate" style="font-family:var(--font-heading);font-weight:600;color:var(--text-heading);">${escapeHtml(f.name)}</div>
                        <div class="text-truncate" style="font-size:12px;color:${online ? 'var(--success-text)' : 'var(--text-secondary)'};">${online ? 'Online' : escapeHtml(f.email)}</div>
                      </div>
                    </div>
                    <span style="color:var(--text-muted);display:inline-flex;flex-shrink:0;">${icon('arrowRight')}</span>
                  </button>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>
    `;

    contactsView.querySelector('#mobile-create-group-btn')?.addEventListener('click', openCreateGroupModal);
    contactsView.querySelector('#mobile-add-friend-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = contactsView.querySelector('#mobile-add-friend-input');
      if (await handleSendFriendRequest(input?.value)) {
        if (input) input.value = '';
      }
    });
    contactsView.querySelectorAll('[data-mob-accept]').forEach((btn) => {
      btn.addEventListener('click', () => handleAcceptRequest(btn.getAttribute('data-mob-accept')));
    });
    contactsView.querySelectorAll('[data-mob-decline]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeclineRequest(btn.getAttribute('data-mob-decline')));
    });
    const friendMap = new Map(friendsList.map((f) => [f._id, { ...f, role: 'Friend' }]));
    contactsView.querySelectorAll('[data-mob-open-friend]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const contact = friendMap.get(btn.getAttribute('data-mob-open-friend'));
        if (contact) {
          state.mobileTab = 'chats';
          selectConversation(contact);
        }
      });
    });
  }

  if (tempView) {
    renderTemporaryDashboardInto(tempView);
  }

  if (aiView) {
    renderMobileAiAssistantView(aiView, {
      onOpenConversationSummary: (roomId, name) => openSummaryModal(roomId, name)
    });
  }

  if (profileView) {
    profileView.innerHTML = `
      <header class="mobile-panel-header">
        <h2 class="mobile-panel-title">Profile</h2>
      </header>
      <div class="mobile-panel-scroll">
        <form class="mobile-card" id="mobile-profile-form">
          <div style="display:flex;align-items:flex-start;gap:14px;">
            <div style="position:relative;cursor:pointer;flex-shrink:0;" id="mobile-avatar-trigger">
              <div id="mobile-avatar-preview">${renderAvatar(state.myName, state.myProfilePic, { sizeClass: 'avatar-lg' })}</div>
              <span style="position:absolute;bottom:-2px;right:-2px;width:24px;height:24px;border-radius:99px;background:var(--brand-accent);color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid var(--surface-main);">
                ${icon('camera')}
              </span>
              <input type="file" id="mobile-avatar-input" accept="image/*" class="sr-only" />
            </div>
            <div style="min-width:0;flex:1;">
              <div style="font-family:var(--font-heading);font-weight:600;color:var(--text-heading);">${escapeHtml(state.myName)}</div>
              <div style="font-size:12.5px;color:var(--text-secondary);word-break:break-all;">${escapeHtml(state.myEmail)}</div>
              <div class="profile-photo-actions">
                <button type="button" class="btn btn-secondary btn-sm" id="mobile-upload-photo-btn">
                  ${icon('camera')} Change Photo
                </button>
                <button
                  type="button"
                  class="btn btn-danger-soft btn-sm"
                  id="mobile-remove-photo-btn"
                  ${state.myProfilePic ? '' : 'style="display:none;"'}
                >
                  ${icon('trash')} Remove Photo
                </button>
              </div>
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="mobile-name-input">Display Name</label>
            <input id="mobile-name-input" type="text" required maxlength="60" class="text-input" value="${escapeHtml(state.myName)}" />
          </div>

          <button type="submit" class="btn btn-primary" style="min-height:44px;">Save Profile</button>
        </form>

        <div class="mobile-card">
          <h3 class="card-title-sm">Appearance</h3>
          <button type="button" class="btn btn-secondary btn-block-start" style="min-height:44px;" data-theme-toggle data-theme-label>
            ${icon('moon')}
            <span>Dark mode</span>
          </button>
        </div>

        <div class="mobile-card">
          <h3 class="card-title-sm">Saved Messages</h3>
          <button type="button" class="btn btn-secondary" id="mobile-saved-msgs-btn" style="min-height:44px;">
            ${icon('bookmark')} Open Saved Messages
          </button>
        </div>

        <div class="mobile-card">
          <h3 class="card-title-sm">Account</h3>
          <button type="button" class="btn btn-danger-soft" id="mobile-logout-btn" style="min-height:44px;">
            ${icon('logOut')} Sign Out
          </button>
        </div>
      </div>
    `;

    let pendingPic = state.myProfilePic;
    const mobFile = profileView.querySelector('#mobile-avatar-input');
    const mobPreview = profileView.querySelector('#mobile-avatar-preview');
    const mobName = profileView.querySelector('#mobile-name-input');
    const mobRemoveBtn = profileView.querySelector('#mobile-remove-photo-btn');
    const syncMobRemove = () => {
      if (mobRemoveBtn) mobRemoveBtn.style.display = pendingPic ? 'inline-flex' : 'none';
    };
    profileView.querySelector('#mobile-avatar-trigger')?.addEventListener('click', () => mobFile?.click());
    profileView.querySelector('#mobile-upload-photo-btn')?.addEventListener('click', () => mobFile?.click());
    mobFile?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        pendingPic = await compressProfileImage(f);
        if (mobPreview) mobPreview.innerHTML = renderAvatar(mobName?.value || state.myName, pendingPic, { sizeClass: 'avatar-lg' });
        syncMobRemove();
      } catch (err) {
        showToast(err.message || 'Image error.', 'error');
      }
    });
    mobRemoveBtn?.addEventListener('click', async () => {
      mobRemoveBtn.disabled = true;
      const ok = await handleDeleteProfilePic(mobName?.value);
      mobRemoveBtn.disabled = false;
      if (ok) {
        pendingPic = '';
        if (mobPreview) mobPreview.innerHTML = renderAvatar(mobName?.value || state.myName, '', { sizeClass: 'avatar-lg' });
        syncMobRemove();
        updateMobileTabViews();
      }
    });
    profileView.querySelector('#mobile-profile-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await handleSaveProfile(mobName?.value, pendingPic);
    });
    profileView.querySelector('#mobile-saved-msgs-btn')?.addEventListener('click', openSavedMessagesModal);
    profileView.querySelector('#mobile-logout-btn')?.addEventListener('click', () => onLogoutCallback?.());
    syncThemeToggleButtons();
  }
}

function renderWorkspace() {
  if (!rootEl) return;
  const reqCount = state.friendRequests.length;

  rootEl.innerHTML = `
    <div class="app-shell ${state.mobileChatOpen && state.selectedChat ? 'is-mobile-chat-open' : ''}" id="app-shell" data-mobile-tab="${state.mobileTab}">
      <!-- Left Sidebar / Mobile Chats Inbox -->
      <aside class="sidebar-panel" aria-label="Conversations sidebar">
        <header class="sidebar-header">
          <div class="brand-lockup">
            <img src="./assets/logo_.png" alt="Candy Chat" class="brand-logo" />
            <h1 class="brand-title">Candy Chat</h1>
          </div>
          <div class="header-actions">
            <button type="button" class="icon-btn theme-toggle-btn" id="theme-toggle-btn" data-theme-toggle title="Toggle dark/light theme" aria-label="Toggle color theme">
              ${icon('moon')}
            </button>
            <button type="button" class="icon-btn" id="open-saved-btn" title="Saved Messages" aria-label="Saved messages">
              ${renderPngIcon('save.png', 'composer-icon-mono', 'header-png-icon')}
            </button>
            <button type="button" class="icon-btn" id="open-notifications-btn" title="Friend Requests" aria-label="Friend requests">
              ${renderPngIcon(reqCount > 0 ? 'notification.png' : 'bell.png', 'composer-icon-mono', 'header-png-icon')}
              ${reqCount > 0 ? `<span class="notif-dot">${reqCount}</span>` : ''}
            </button>
          </div>
        </header>

        <div class="sidebar-controls">
          <div class="input-wrap">
            <span class="input-icon">${icon('search')}</span>
            <input
              type="search"
              id="conversation-search-input"
              class="text-input has-left-icon sidebar-search-input"
              placeholder="Search conversations..."
              value="${escapeHtml(state.searchQuery)}"
            />
          </div>
          <form class="add-friend-form" id="desktop-add-friend-form">
            <input
              type="email"
              required
              id="desktop-add-friend-input"
              class="text-input add-friend-input"
              placeholder="Add friend by email..."
            />
            <button type="submit" class="btn btn-primary add-friend-btn" title="Send friend request" aria-label="Send friend request">
              ${renderPngIcon('add-friend.png', '', 'add-friend-png-icon')}
            </button>
          </form>
          <button
            type="button"
            class="sidebar-temp-btn ${!state.selectedChat && state.workspaceView === 'temporary' ? 'is-active' : ''}"
            id="open-temp-dashboard-btn"
            title="Create or manage private temporary chatrooms"
          >
            <span class="sidebar-temp-btn-left">
              ${icon('clock')}
              <span>Temporary Chat</span>
            </span>
            <span class="sidebar-temp-count" style="${(state.temporaryRooms || []).length > 0 ? '' : 'display:none;'}">${(state.temporaryRooms || []).length} Active</span>
          </button>
        </div>

        <div class="sidebar-section-label">
          <span>Conversations (<span id="sidebar-conv-count">${getAllContacts().length}</span>)</span>
          <div class="sidebar-section-actions">
            <button type="button" class="sidebar-new-group-btn" id="open-create-group-btn" title="Create group chat with friends">
              ${icon('plus')}
              <span>New Group</span>
            </button>
          </div>
        </div>

        <div class="conversation-list" id="conversation-list" role="list"></div>

        <div class="sidebar-profile">
          <button type="button" class="profile-trigger" id="open-profile-modal-btn" title="Edit profile &amp; settings">
            ${renderAvatar(state.myName, state.myProfilePic, { showStatus: true, isOnline: true })}
            <div class="profile-text">
              <div class="profile-name">${escapeHtml(state.myName)}</div>
              <div class="profile-email">${escapeHtml(state.myEmail)}</div>
            </div>
          </button>
          <button type="button" class="icon-btn" id="desktop-logout-btn" title="Sign out" aria-label="Sign out">
            ${icon('logOut')}
          </button>
        </div>
      </aside>

      <!-- Mobile Tab Panels -->
      <section class="mobile-panel-view" id="mobile-contacts-view" ${state.mobileTab === 'contacts' ? '' : 'style="display:none;"'}></section>
      <section class="mobile-panel-view" id="mobile-temp-view" ${state.mobileTab === 'temp' ? '' : 'style="display:none;"'}></section>
      <section class="mobile-panel-view" id="mobile-ai-view" ${state.mobileTab === 'ai' ? '' : 'style="display:none;"'}></section>
      <section class="mobile-panel-view" id="mobile-profile-view" ${state.mobileTab === 'profile' ? '' : 'style="display:none;"'}></section>

      <!-- Main Conversation Area -->
      <main class="chat-stage" id="chat-stage"></main>

      <!-- Mobile Bottom Navigation -->
      <nav class="mobile-bottom-nav" aria-label="Mobile navigation">
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'chats' ? 'is-active' : ''}" data-mobile-nav="chats">
          <span class="mobile-nav-pill">${renderPngIcon('chat.png', 'is-mono', 'mobile-nav-icon')}</span>
          <span>Chats</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'contacts' ? 'is-active' : ''}" data-mobile-nav="contacts">
          <span class="mobile-nav-pill">
            ${renderPngIcon('contact.png', 'is-mono', 'mobile-nav-icon')}
            ${reqCount > 0 ? `<span class="mobile-nav-badge">${reqCount}</span>` : ''}
          </span>
          <span>Contacts</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'temp' ? 'is-active' : ''}" data-mobile-nav="temp">
          <span class="mobile-nav-pill">
            ${icon('clock')}
            ${(state.temporaryRooms || []).length > 0 ? `<span class="mobile-nav-badge">${(state.temporaryRooms || []).length}</span>` : ''}
          </span>
          <span>Temporary</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'ai' ? 'is-active' : ''}" data-mobile-nav="ai">
          <span class="mobile-nav-pill">${renderPngIcon('ai.png', 'is-mono', 'mobile-nav-icon')}</span>
          <span>AI</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'profile' ? 'is-active' : ''}" data-mobile-nav="profile">
          <span class="mobile-nav-pill">${renderPngIcon('profile.png', '', 'mobile-nav-icon')}</span>
          <span>Profile</span>
        </button>
      </nav>
    </div>
  `;

  updateSidebarList();
  updateChatViewOnly();
  updateMobileTabViews();
  updateConnectionBanner();
  syncThemeToggleButtons();

  rootEl.querySelector('#open-saved-btn')?.addEventListener('click', openSavedMessagesModal);
  rootEl.querySelector('#open-notifications-btn')?.addEventListener('click', openNotificationsModal);
  rootEl.querySelector('#open-create-group-btn')?.addEventListener('click', openCreateGroupModal);
  rootEl.querySelector('#open-temp-dashboard-btn')?.addEventListener('click', openTemporaryDashboard);
  rootEl.querySelector('#open-profile-modal-btn')?.addEventListener('click', openProfileModal);
  rootEl.querySelector('#desktop-logout-btn')?.addEventListener('click', () => onLogoutCallback?.());

  rootEl.querySelector('#conversation-search-input')?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    updateSidebarList();
  });

  rootEl.querySelector('#desktop-add-friend-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = rootEl.querySelector('#desktop-add-friend-input');
    if (await handleSendFriendRequest(input?.value)) {
      if (input) input.value = '';
    }
  });

  rootEl.querySelectorAll('[data-mobile-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mobileTab = btn.getAttribute('data-mobile-nav');
      state.mobileChatOpen = false;
      renderWorkspace();
    });
  });
}

export async function mountChatWorkspace(root, { onLogout }) {
  rootEl = root;
  onLogoutCallback = onLogout;

  if (!documentClickBound) {
    documentClickBound = true;
    document.addEventListener('click', (e) => {
      if (state.openHeaderMenu) {
        state.openHeaderMenu = false;
        updateChatHeader();
      }
      if (state.openMessageMenuId) {
        state.openMessageMenuId = null;
        updateChatMessages();
      }
      if (state.openReactionPickerMsgId) {
        state.openReactionPickerMsgId = null;
        updateChatMessages();
      }
      if (
        state.emojiPickerOpen &&
        !e.target.closest('#emoji-picker-host') &&
        !e.target.closest('#emoji-toggle-btn')
      ) {
        state.emojiPickerOpen = false;
        updateEmojiPickerHost();
      }
    });
  }

  renderWorkspace();
  connectSocket();
  await Promise.all([fetchUserProfile(), fetchUserGroups(), fetchAiAvailability(), fetchActiveTemporaryRooms()]);
  renderWorkspace();
}

export function unmountChatWorkspace() {
  stopVoiceInput();
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
