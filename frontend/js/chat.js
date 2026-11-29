import { io } from './vendor/socket.io.esm.min.js';
import { getBackendUrl, STORAGE_KEYS } from './config.js';
import { usersApi, messagesApi, aiApi, groupsApi } from './api.js';
import {
  state,
  setState,
  getAllContacts,
  getRoomIdForContact,
  getCurrentRoomId,
  isContactOnline
} from './state.js';
import { icon } from './icons.js';
import { escapeHtml, showToast, openModal, closeModal, showConfirm } from './ui.js';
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
    ? icon('globe')
    : isGroup && !avatarUrl
      ? icon('users')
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
    if (messages.length > 0) {
      const last = messages[messages.length - 1];
      state.lastMessageByRoom[roomId] = {
        text: last.text?.trim() || (last.attachment ? `Sent ${last.attachmentType === 'image' ? 'an image' : last.fileName || 'a file'}` : ''),
        time: last.time || '',
        senderName: last.senderName || ''
      };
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
    if (roomId) socket.emit('join_room', roomId);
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
    if (data.chatId !== currentRoom || (window.innerWidth < 768 && !state.mobileChatOpen)) {
      state.unreadByRoom[data.chatId] = (state.unreadByRoom[data.chatId] || 0) + 1;
    }

    updateSidebarList();
    if (data.chatId === currentRoom) {
      updateChatMessages();
      scrollMessagesToBottom(rootEl?.querySelector('#messages-scroll'));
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
                <div style="font-family:var(--font-heading);font-weight:600;color:var(--deep-slate);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(req.name || 'Agent')}</div>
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
            <span style="position:absolute;bottom:-2px;right:-2px;width:28px;height:28px;border-radius:99px;background:var(--primary-blue);color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid var(--surface-main);">
              ${icon('camera')}
            </span>
            <input type="file" id="modal-avatar-input" accept="image/*" class="sr-only" />
          </div>
          <div style="min-width:0;flex:1;">
            <div style="font-family:var(--font-heading);font-size:16px;font-weight:600;color:var(--deep-slate);">${escapeHtml(state.myName)}</div>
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
                  <div style="font-family:var(--font-heading);font-weight:600;color:var(--deep-slate);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(f.name || 'Agent')}</div>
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
            <div style="font-family:var(--font-heading);font-size:17px;font-weight:600;color:var(--deep-slate);">${escapeHtml(currentGroup.name)}</div>
            ${currentGroup.description ? `<div style="font-size:13px;color:var(--text-secondary);margin-top:2px;">${escapeHtml(currentGroup.description)}</div>` : ''}
            <div style="margin-top:6px;">
              <span class="badge-pill is-sage">${members.length} members</span>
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
                      <div style="font-weight:600;color:var(--deep-slate);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${escapeHtml(m.name || 'Agent')}${m._id === state.myId ? ' (You)' : ''}
                      </div>
                      <div style="font-size:12px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(m.email)}</div>
                    </div>
                  </div>
                  ${isCreator ? '<span class="badge-pill is-blue">Creator</span>' : ''}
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

function selectConversation(contact) {
  if (!contact) return;
  stopVoiceInput();
  const roomId = getRoomIdForContact(contact);
  state.selectedChat = contact;
  state.openMessageMenuId = null;
  state.openHeaderMenu = false;
  state.emojiPickerOpen = false;
  state.smartRepliesOpen = false;
  state.mobileChatOpen = window.innerWidth < 768;
  if (roomId) {
    state.unreadByRoom[roomId] = 0;
    socket?.emit('join_room', roomId);
  }
  updateShellClasses();
  updateSidebarList();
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
  state.openHeaderMenu = false;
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
  const badge = rootEl?.querySelector('#socket-status-pill');
  if (!badge) return;
  if (state.socketConnected) {
    badge.className = 'badge-pill is-sage';
    badge.innerHTML = `<span class="inline-status-dot"></span><span>Live</span>`;
  } else {
    badge.className = 'badge-pill';
    badge.innerHTML = `${icon('wifiOff')}<span>Sync</span>`;
  }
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

    const previewText = typing
      ? (isGroup || isGlobal ? `${typing.userName || 'Someone'} is typing...` : 'Typing...')
      : last?.text
        ? ((isGroup || isGlobal) && last.senderName ? `${last.senderName}: ${last.text}` : last.text)
        : contact.role || 'Tap to message';

    return `
      <button
        type="button"
        class="conversation-item ${isSelected ? 'is-selected' : ''}"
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
      ? 'Public channel • All verified users'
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
      <button type="button" class="btn btn-sage btn-ai-summary" id="ai-summarize-btn" title="Summarize conversation with Gemini AI">
        ${icon('sparkles')}
        <span class="btn-label">AI Summary</span>
      </button>

      <button type="button" class="icon-btn" id="chat-menu-btn" aria-label="Conversation options">
        ${icon('moreVertical')}
      </button>

      ${state.openHeaderMenu ? `
        <div class="dropdown-menu" role="menu">
          ${isGroup ? `
            <button type="button" class="dropdown-item" id="menu-group-info">
              ${icon('users')}
              <span>Group info &amp; members</span>
            </button>
          ` : ''}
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

function updateChatMessages() {
  const scrollEl = rootEl?.querySelector('#messages-scroll');
  const roomId = getCurrentRoomId();
  if (!scrollEl || !state.selectedChat || !roomId) return;

  renderMessageStream(scrollEl, {
    messages: state.messagesByRoom[roomId] || [],
    selectedChat: state.selectedChat,
    isLoading: state.loadingMessages,
    typingUser: state.typingUsersByRoom[roomId] || null,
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
      updateChatMessages();
      updateSidebarList();
    },
    onRefreshState: updateChatMessages
  });
}

function updateSmartRepliesAndAttachments() {
  const roomId = getCurrentRoomId();
  const smartHost = rootEl?.querySelector('#smart-reply-host');
  const attachHost = rootEl?.querySelector('#attachment-preview-host');
  const textarea = rootEl?.querySelector('#composer-textarea');
  const sendBtn = rootEl?.querySelector('#composer-send-btn');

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
        state.draftByRoom[roomId] = picked.text;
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
      if (roomId) state.draftByRoom[roomId] = nextVal;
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
    micBtn.innerHTML = icon(isVoiceListening ? 'micOff' : 'mic');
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
    state.draftByRoom[roomId] = combined;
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

function sendCurrentMessage() {
  stopVoiceInput();
  const textarea = rootEl?.querySelector('#composer-textarea');
  const roomId = getCurrentRoomId();
  if (!state.selectedChat || !roomId || !textarea) return;

  const text = textarea.value;
  if (!text.trim() && !state.selectedFile) return;

  const newMsg = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text,
    sender: 'me',
    senderId: state.myId,
    senderEmail: state.myEmail,
    senderName: state.myName,
    chatId: roomId,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    avatar: state.myProfilePic || '',
    attachment: state.selectedFile?.data || null,
    attachmentType: state.selectedFile?.type || null,
    fileName: state.selectedFile?.name || null
  };

  appendMessageUnique(roomId, newMsg);
  socket?.emit('send_message', { ...newMsg, sender: 'other' }, (ack) => {
    if (ack && !ack.ok) {
      showToast(ack.message || 'Message failed to deliver.', 'error');
    }
  });

  socket?.emit('stop_typing', roomId);
  clearTimeout(typingStopTimer);

  textarea.value = '';
  state.draftByRoom[roomId] = '';
  state.selectedFile = null;
  state.emojiPickerOpen = false;
  state.smartRepliesOpen = false;
  autoResizeTextarea(textarea);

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
    const friendsCount = (state.friends || []).length;
    const groupsCount = (state.groups || []).length;
    stage.innerHTML = `
      <div class="stage-welcome">
        <div class="stage-welcome-card">
          <img src="./assets/logo_.png" alt="Candy Chat" style="width:64px;height:64px;object-fit:contain;" />
          <h2 style="font-size:22px;font-weight:600;">Welcome, ${escapeHtml(state.myName)}</h2>
          <p style="font-size:14px;color:var(--text-secondary);line-height:1.6;">
            Choose a conversation from the sidebar, start a group chat with friends, or open the public Global Group when you’re ready.
          </p>
          <div class="stage-welcome-features">
            <span class="badge-pill is-sage">${icon('users')} ${friendsCount} ${friendsCount === 1 ? 'Friend' : 'Friends'}</span>
            <span class="badge-pill is-blue">${icon('messageSquare')} ${groupsCount} ${groupsCount === 1 ? 'Group' : 'Groups'}</span>
            <span class="badge-pill is-blue">${icon('sparkles')} Gemini AI Ready</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:8px;">
            <button type="button" class="btn btn-primary" id="welcome-create-group">
              ${icon('plus')} New Group Chat
            </button>
            <button type="button" class="btn btn-secondary" id="welcome-open-global">
              ${icon('globe')} Open Global Group
            </button>
          </div>
        </div>
      </div>
    `;
    stage.querySelector('#welcome-create-group')?.addEventListener('click', openCreateGroupModal);
    stage.querySelector('#welcome-open-global')?.addEventListener('click', () => {
      const globalContact = getAllContacts()[0];
      if (globalContact) selectConversation(globalContact);
    });
    return;
  }

  const roomId = getCurrentRoomId();
  const draft = roomId ? (state.draftByRoom[roomId] || '') : '';

  stage.innerHTML = `
    <header class="chat-header" id="chat-header"></header>
    <div class="messages-scroll" id="messages-scroll" role="log" aria-live="polite"></div>
    <div class="composer-area" id="composer-area">
      <div id="emoji-picker-host"></div>
      <div id="voice-status-host"></div>
      <div id="smart-reply-host"></div>
      <div id="attachment-preview-host"></div>
      <form class="composer-form" id="composer-form">
        <button type="button" class="icon-btn" id="emoji-toggle-btn" title="Insert emoji" aria-label="Open emoji picker">
          ${icon('smile')}
        </button>
        <button type="button" class="icon-btn" id="attach-file-btn" title="Attach image or document" aria-label="Attach file">
          ${icon('paperclip')}
        </button>
        <input type="file" id="attachment-file-input" accept="image/*,.pdf,.doc,.docx,.txt" class="sr-only" />
        <textarea
          id="composer-textarea"
          class="composer-textarea"
          rows="1"
          placeholder="Message ${escapeHtml(state.selectedChat.name)}..."
        >${escapeHtml(draft)}</textarea>
        <button type="button" class="icon-btn" id="voice-input-btn" title="Voice to text" aria-label="Start voice input">
          ${icon('mic')}
        </button>
        <button type="button" class="icon-btn" id="smart-reply-btn" title="Generate AI Smart Replies" aria-label="AI Smart Replies">
          ${icon('sparkles')}
        </button>
        <button type="submit" class="composer-send-btn" id="composer-send-btn" aria-label="Send message">
          ${icon('send')}
        </button>
      </form>
    </div>
  `;

  updateChatHeader();
  updateChatMessages();
  updateSmartRepliesAndAttachments();
  updateEmojiPickerHost();
  updateVoiceStatusHost();

  const textarea = stage.querySelector('#composer-textarea');
  const fileInput = stage.querySelector('#attachment-file-input');

  if (textarea) {
    autoResizeTextarea(textarea);
    textarea.addEventListener('input', () => {
      const rId = getCurrentRoomId();
      if (rId) state.draftByRoom[rId] = textarea.value;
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
            <button type="submit" class="btn btn-primary add-friend-btn">${icon('userPlus')} Add</button>
          </form>
        </div>

        ${state.friendRequests.length > 0 ? `
          <div class="mobile-card">
            <h3 style="font-size:14.5px;font-weight:600;">Pending Requests (${state.friendRequests.length})</h3>
            <div class="request-list">
              ${state.friendRequests.map((req) => `
                <div class="request-card">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                    ${renderAvatar(req.name || 'Agent', req.avatar)}
                    <div style="min-width:0;">
                      <div style="font-weight:600;color:var(--deep-slate);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(req.name || 'Agent')}</div>
                      <div style="font-size:12px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(req.email)}</div>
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
                  <button type="button" class="request-card" style="width:100%;text-align:left;" data-mob-open-friend="${escapeHtml(f._id)}">
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                      ${renderAvatar(f.name, f.avatar, { showStatus: true, isOnline: online })}
                      <div style="min-width:0;">
                        <div style="font-family:var(--font-heading);font-weight:600;color:var(--deep-slate);">${escapeHtml(f.name)}</div>
                        <div style="font-size:12px;color:${online ? 'var(--deep-green)' : 'var(--text-secondary)'};">${online ? 'Online' : escapeHtml(f.email)}</div>
                      </div>
                    </div>
                    <span class="badge-pill is-blue">${icon('messageSquare')} Chat</span>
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

  if (aiView) {
    renderMobileAiAssistantView(aiView, {
      onOpenConversationSummary: (roomId, name) => openSummaryModal(roomId, name)
    });
  }

  if (profileView) {
    profileView.innerHTML = `
      <header class="mobile-panel-header">
        <h2 class="mobile-panel-title">Profile</h2>
        <span id="mobile-profile-status" class="badge-pill ${state.socketConnected ? 'is-sage' : ''}">
          ${state.socketConnected ? 'Connected' : 'Offline'}
        </span>
      </header>
      <div class="mobile-panel-scroll">
        <form class="mobile-card" id="mobile-profile-form">
          <div style="display:flex;align-items:flex-start;gap:14px;">
            <div style="position:relative;cursor:pointer;flex-shrink:0;" id="mobile-avatar-trigger">
              <div id="mobile-avatar-preview">${renderAvatar(state.myName, state.myProfilePic, { sizeClass: 'avatar-lg' })}</div>
              <span style="position:absolute;bottom:-2px;right:-2px;width:24px;height:24px;border-radius:99px;background:var(--primary-blue);color:#fff;display:flex;align-items:center;justify-content:center;border:2px solid var(--surface-main);">
                ${icon('camera')}
              </span>
              <input type="file" id="mobile-avatar-input" accept="image/*" class="sr-only" />
            </div>
            <div style="min-width:0;flex:1;">
              <div style="font-family:var(--font-heading);font-weight:600;color:var(--deep-slate);">${escapeHtml(state.myName)}</div>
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
          <h3 style="font-size:14.5px;font-weight:600;">Account Session</h3>
          <p style="font-size:12.5px;color:var(--text-secondary);">Signed in securely with JWT authentication.</p>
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
    profileView.querySelector('#mobile-logout-btn')?.addEventListener('click', () => onLogoutCallback?.());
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
            <span id="socket-status-pill" class="badge-pill ${state.socketConnected ? 'is-sage' : ''}" style="font-size:11px;padding:2px 8px;">
              ${state.socketConnected ? '<span class="inline-status-dot"></span><span>Live</span>' : '<span>Syncing</span>'}
            </span>
            <button type="button" class="icon-btn" id="open-notifications-btn" title="Friend Requests" aria-label="Friend requests">
              ${icon('bell')}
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
              ${icon('userPlus')}
            </button>
          </form>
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
      <section class="mobile-panel-view" id="mobile-ai-view" ${state.mobileTab === 'ai' ? '' : 'style="display:none;"'}></section>
      <section class="mobile-panel-view" id="mobile-profile-view" ${state.mobileTab === 'profile' ? '' : 'style="display:none;"'}></section>

      <!-- Main Conversation Area -->
      <main class="chat-stage" id="chat-stage"></main>

      <!-- Mobile Bottom Navigation -->
      <nav class="mobile-bottom-nav" aria-label="Mobile navigation">
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'chats' ? 'is-active' : ''}" data-mobile-nav="chats">
          <span class="mobile-nav-pill">${icon('messageSquare')}</span>
          <span>Chats</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'contacts' ? 'is-active' : ''}" data-mobile-nav="contacts">
          <span class="mobile-nav-pill">
            ${icon('users')}
            ${reqCount > 0 ? `<span class="mobile-nav-badge">${reqCount}</span>` : ''}
          </span>
          <span>Contacts</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'ai' ? 'is-active' : ''}" data-mobile-nav="ai">
          <span class="mobile-nav-pill">${icon('sparkles')}</span>
          <span>AI</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.mobileTab === 'profile' ? 'is-active' : ''}" data-mobile-nav="profile">
          <span class="mobile-nav-pill">${icon('user')}</span>
          <span>Profile</span>
        </button>
      </nav>
    </div>
  `;

  updateSidebarList();
  updateChatViewOnly();
  updateMobileTabViews();
  updateConnectionBanner();

  rootEl.querySelector('#open-notifications-btn')?.addEventListener('click', openNotificationsModal);
  rootEl.querySelector('#open-create-group-btn')?.addEventListener('click', openCreateGroupModal);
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
  await Promise.all([fetchUserProfile(), fetchUserGroups(), fetchAiAvailability()]);
  renderWorkspace();
}

export function unmountChatWorkspace() {
  stopVoiceInput();
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
