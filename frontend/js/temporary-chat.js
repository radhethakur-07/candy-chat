import { io } from './vendor/socket.io.esm.min.js';
import { getBackendUrl } from './config.js';
import { temporaryRoomsApi } from './api.js';
import { state } from './state.js';
import { icon } from './icons.js';
import { escapeHtml, showToast, openModal, closeModal, showConfirm, syncThemeToggleButtons } from './ui.js';
import { renderEmojiPicker } from './emoji-picker.js';
import { isEmojiOnlyMessage } from './emoji-data.js';

const TEMP_SESSION_PREFIX = 'candy_temp_session_';
const TEMP_INVITE_PREFIX = 'candy_temp_invite_';

let selectedLifetimeMinutes = 60;
let dashboardTimerInterval = null;

// Standalone temporary chatroom view state (strictly isolated from regular chats/state.messagesByRoom)
let activeMount = null;

function parseTempIdentifierInput(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { type: 'empty', value: '' };

  const tokenInUrl = trimmed.match(/\/temp\/([^/?#]+)/i);
  if (tokenInUrl) {
    return { type: 'token', value: decodeURIComponent(tokenInUrl[1]) };
  }
  const codeInUrl = trimmed.match(/\/temp-code\/([^/?#]+)/i);
  if (codeInUrl) {
    return { type: 'code', value: decodeURIComponent(codeInUrl[1]).toUpperCase() };
  }
  if (/^[A-Za-z0-9_-]{16,128}$/.test(trimmed) && !/^temp_[a-f0-9]{16,64}$/i.test(trimmed)) {
    return { type: 'token', value: trimmed };
  }
  return { type: 'code', value: trimmed.toUpperCase() };
}

function renderRoomIdPill(shortCode, extraClass = '', compactLabel = 'Room ID') {
  const code = String(shortCode || '').trim();
  if (!code) return '';
  return `
    <button
      type="button"
      class="temp-room-id-pill ${extraClass}"
      data-temp-copy-id="${escapeHtml(code)}"
      title="Tap to copy Room ID (${escapeHtml(code)})"
      aria-label="Copy Room ID ${escapeHtml(code)}"
    >
      <span class="temp-room-id-label">${escapeHtml(compactLabel)}</span>
      <span class="temp-room-id-val">${escapeHtml(code)}</span>
      <span class="temp-room-id-copy" aria-hidden="true">${icon('copy')}</span>
    </button>
  `;
}

function getStoredTempSession(roomId) {
  if (!roomId) return '';
  try {
    return sessionStorage.getItem(`${TEMP_SESSION_PREFIX}${roomId}`) || '';
  } catch {
    return '';
  }
}

function setStoredTempSession(roomId, sessionToken) {
  if (!roomId || !sessionToken) return;
  try {
    sessionStorage.setItem(`${TEMP_SESSION_PREFIX}${roomId}`, sessionToken);
  } catch {
    // Ignore storage errors
  }
}

function clearStoredTempSession(roomId) {
  if (!roomId) return;
  try {
    sessionStorage.removeItem(`${TEMP_SESSION_PREFIX}${roomId}`);
  } catch {
    // Ignore storage errors
  }
}

export function getStoredInviteToken(roomId) {
  if (!roomId) return '';
  if (state.tempInviteTokensByRoom?.[roomId]) {
    return state.tempInviteTokensByRoom[roomId];
  }
  try {
    return sessionStorage.getItem(`${TEMP_INVITE_PREFIX}${roomId}`) || '';
  } catch {
    return '';
  }
}

function setStoredInviteToken(roomId, token) {
  if (!roomId || !token) return;
  state.tempInviteTokensByRoom[roomId] = token;
  try {
    sessionStorage.setItem(`${TEMP_INVITE_PREFIX}${roomId}`, token);
  } catch {
    // Ignore storage errors
  }
}

function clearStoredInviteToken(roomId) {
  if (!roomId) return;
  delete state.tempInviteTokensByRoom[roomId];
  try {
    sessionStorage.removeItem(`${TEMP_INVITE_PREFIX}${roomId}`);
  } catch {
    // Ignore storage errors
  }
}

export function buildTempInviteUrl(token) {
  if (!token) return '';
  return `${window.location.origin}/#/temp/${encodeURIComponent(token)}`;
}

function formatCountdown(expiresAt) {
  const diffMs = Math.max(0, new Date(expiresAt).getTime() - Date.now());
  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function renderParticipantAvatar(name, avatarUrl, online = false, showDot = true) {
  const initial = (name || 'G').trim().charAt(0).toUpperCase() || 'G';
  const inner = avatarUrl
    ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" class="avatar-img" />`
    : escapeHtml(initial);
  return `
    <div class="avatar avatar-sm">
      ${inner}
      ${showDot ? `<span class="status-dot ${online ? 'is-online' : ''}" title="${online ? 'Online' : 'Offline'}"></span>` : ''}
    </div>
  `;
}

async function copyTextWithFeedback(
  text,
  btnEl = null,
  toastMessage = 'Invitation link copied to clipboard.',
  { compact = false } = {}
) {
  if (!text) return false;
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }

  if (!copied) {
    const tempInput = document.createElement('textarea');
    tempInput.value = text;
    tempInput.setAttribute('readonly', '');
    tempInput.style.position = 'fixed';
    tempInput.style.opacity = '0';
    document.body.appendChild(tempInput);
    tempInput.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    tempInput.remove();
  }

  if (copied) {
    showToast(toastMessage, 'success', 2500);
    if (btnEl) {
      if (compact) {
        const iconSlot = btnEl.querySelector('.temp-room-id-copy');
        if (iconSlot) {
          const prevIcon = iconSlot.innerHTML;
          iconSlot.innerHTML = icon('check');
          btnEl.classList.add('is-copied');
          setTimeout(() => {
            if (iconSlot.isConnected) iconSlot.innerHTML = prevIcon;
            btnEl.classList.remove('is-copied');
          }, 1800);
        }
      } else {
        const prev = btnEl.innerHTML;
        btnEl.innerHTML = `${icon('check')}<span>Copied!</span>`;
        setTimeout(() => {
          if (btnEl.isConnected) btnEl.innerHTML = prev;
        }, 1800);
      }
    }
  } else {
    showToast('Could not copy automatically. Select and copy manually.', 'info');
  }
  return copied;
}

function bindCopyIdButtons(scope = document) {
  scope.querySelectorAll('[data-temp-copy-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.getAttribute('data-temp-copy-id');
      if (code) {
        copyTextWithFeedback(code, btn, `Room ID ${code} copied to clipboard.`, { compact: true });
      }
    });
  });
}

function bindRoomIdLookupForm(formEl, { inputSelector, buttonSelector, errorSelector, onSuccess }) {
  if (!formEl) return;
  const input = formEl.querySelector(inputSelector);
  const submitBtn = formEl.querySelector(buttonSelector);
  const errHost = formEl.querySelector(errorSelector);

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const parsed = parseTempIdentifierInput(input?.value || '');
    if (parsed.type === 'empty') {
      if (errHost) {
        errHost.innerHTML = `<div class="auth-banner is-error">${icon('alertCircle')}<div>Please enter a Room ID (for example TC-77A0CA) or paste an invitation link.</div></div>`;
      }
      input?.focus();
      return;
    }

    if (errHost) errHost.innerHTML = '';
    const originalHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span class="spinner spinner-sm"></span><span>Checking Room...</span>';
    }

    try {
      const res = parsed.type === 'token'
        ? await temporaryRoomsApi.validateInvite(parsed.value)
        : await temporaryRoomsApi.lookup(parsed.value);

      if (!res?.room) {
        throw new Error('Room not found or has already ended.');
      }
      onSuccess?.({
        inviteToken: parsed.type === 'token' ? parsed.value : '',
        code: res.room.shortCode,
        room: res.room
      });
    } catch (err) {
      if (errHost) {
        errHost.innerHTML = `<div class="auth-banner is-error">${icon('alertCircle')}<div>${escapeHtml(err.message || 'No active temporary room found for that Room ID.')}</div></div>`;
      }
    } finally {
      if (submitBtn && submitBtn.isConnected) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHtml;
      }
    }
  });
}

async function shareInviteUrl({ url, shortCode, creatorName }) {
  if (!url) return;
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: `Candy Chat Temporary Room (${shortCode || 'Private'})`,
        text: `${creatorName || 'Someone'} invited you to a private temporary Candy Chat room.`,
        url
      });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  await copyTextWithFeedback(url);
}

export function openShareInviteModal({ room, inviteUrl, onOpenRoom }) {
  if (!room) return;
  const url = inviteUrl || '';
  const hasNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  openModal({
    title: 'Share Temporary Invitation',
    iconName: 'share',
    bodyHtml: `
      <div class="stack-md">
        <div class="temp-meta-grid">
          <div class="temp-meta-tile">
            <span class="temp-meta-label">Room ID</span>
            <div class="temp-meta-value-row">
              <span class="temp-meta-value" style="font-family:var(--font-mono);">${escapeHtml(room.shortCode)}</span>
              <button type="button" class="temp-meta-copy-btn" data-temp-copy-id="${escapeHtml(room.shortCode)}" title="Copy Room ID" aria-label="Copy Room ID ${escapeHtml(room.shortCode)}">
                <span class="temp-room-id-copy">${icon('copy')}</span>
              </button>
            </div>
          </div>
          <div class="temp-meta-tile">
            <span class="temp-meta-label">Auto-Expires In</span>
            <span class="temp-meta-value" data-temp-countdown="${escapeHtml(room.expiresAt)}">${formatCountdown(room.expiresAt)}</span>
          </div>
        </div>

        <p style="font-size:13.5px;color:var(--text-secondary);line-height:1.55;">
          Share this private invitation link with one person. Anyone with this link can join as an authenticated user or guest with a display name.
        </p>

        ${url ? `
          <div class="field-group">
            <label class="field-label" for="modal-invite-url-input">Private Invitation URL</label>
            <div class="temp-url-box">
              <input
                id="modal-invite-url-input"
                type="text"
                readonly
                class="temp-url-input"
                value="${escapeHtml(url)}"
              />
              <button type="button" class="btn btn-primary btn-sm" id="modal-copy-invite-btn">
                ${icon('copy')}
                <span>Copy</span>
              </button>
            </div>
          </div>
        ` : `
          <div class="auth-banner is-error">
            ${icon('info')}
            <div>The private invitation link is only shown in the creator session where this room was generated.</div>
          </div>
        `}

        <div style="display:flex;flex-wrap:wrap;gap:10px;">
          ${url && hasNativeShare ? `
            <button type="button" class="btn btn-sage" id="modal-native-share-btn" style="flex:1;min-height:44px;">
              ${icon('share')}
              <span>Share via Device</span>
            </button>
          ` : ''}
          ${typeof onOpenRoom === 'function' ? `
            <button type="button" class="btn btn-secondary" id="modal-enter-temp-room-btn" style="flex:1;min-height:44px;">
              ${icon('arrowRight')}
              <span>Open Chatroom</span>
            </button>
          ` : ''}
        </div>
      </div>
    `,
    onMount: (card) => {
      const urlInput = card.querySelector('#modal-invite-url-input');
      urlInput?.addEventListener('focus', () => urlInput.select());

      const modalTimer = setInterval(() => {
        if (!card.isConnected) {
          clearInterval(modalTimer);
          return;
        }
        updateLiveCountdowns(card);
      }, 1000);

      card.querySelector('#modal-copy-invite-btn')?.addEventListener('click', (e) => {
        copyTextWithFeedback(url, e.currentTarget);
      });
      bindCopyIdButtons(card);
      card.querySelector('#modal-native-share-btn')?.addEventListener('click', () => {
        shareInviteUrl({ url, shortCode: room.shortCode, creatorName: room.creatorName });
      });
      card.querySelector('#modal-enter-temp-room-btn')?.addEventListener('click', () => {
        closeModal();
        onOpenRoom(room);
      });
    }
  });
}

export async function fetchActiveTemporaryRooms() {
  if (!state.token) return [];
  try {
    const res = await temporaryRoomsApi.listActive();
    const entries = Array.isArray(res?.rooms) ? res.rooms : [];
    state.temporaryRooms = entries;
    return entries;
  } catch (err) {
    console.error('Failed to load active temporary rooms:', err);
    return state.temporaryRooms || [];
  }
}

function updateLiveCountdowns(scope = document) {
  scope.querySelectorAll('[data-temp-countdown]').forEach((el) => {
    const iso = el.getAttribute('data-temp-countdown');
    if (iso) {
      el.textContent = formatCountdown(iso);
    }
  });
}

function stopDashboardTimer() {
  if (dashboardTimerInterval) {
    clearInterval(dashboardTimerInterval);
    dashboardTimerInterval = null;
  }
}

export function renderTemporaryDashboard(container, { onOpenRoom, onStateChanged } = {}) {
  if (!container) return;
  stopDashboardTimer();

  const entries = Array.isArray(state.temporaryRooms) ? state.temporaryRooms : [];
  const hasNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  container.innerHTML = `
    <div class="temp-dashboard">
      <div class="temp-dashboard-inner">
        <section class="temp-hero-card" aria-label="Create Temporary Chatroom">
          <div class="temp-hero-top">
            <div class="temp-hero-copy">
              <h2 class="temp-title">Temporary Chat</h2>
              <p class="temp-desc">
                Spin up a private 2-person chatroom with a one-time invitation link. Nothing is saved to your regular DM history or searchable archive—ending the session destroys every message immediately.
              </p>
            </div>
            <div class="temp-shield-badge" aria-hidden="true">
              ${icon('shieldCheck')}
            </div>
          </div>

          <div class="temp-specs-row">
            <span class="temp-spec-pill">${icon('users')} Max 2 Participants</span>
            <span class="temp-spec-pill">${icon('clock')} Auto-Expires Safely</span>
            <span class="temp-spec-pill">${icon('key')} Guests Allowed Without Signup</span>
          </div>

          <div class="temp-create-controls">
            <div class="temp-lifetime-group" role="group" aria-label="Room duration">
              <span class="temp-lifetime-label">Lifetime:</span>
              ${[
                { min: 30, label: '30 min' },
                { min: 60, label: '1 hour' },
                { min: 120, label: '2 hours' }
              ].map((opt) => `
                <button
                  type="button"
                  class="temp-lifetime-chip ${selectedLifetimeMinutes === opt.min ? 'is-selected' : ''}"
                  data-temp-lifetime="${opt.min}"
                >
                  ${opt.label}
                </button>
              `).join('')}
            </div>

            <button
              type="button"
              class="btn btn-primary"
              id="create-temp-chat-btn"
              ${state.tempLoading ? 'disabled' : ''}
              style="min-height:44px;"
            >
              ${state.tempLoading
                ? `<span class="spinner spinner-sm"></span><span>Creating Room...</span>`
                : `${icon('plus')}<span>Create Temporary Chat</span>`}
            </button>
          </div>
        </section>

        <section class="temp-join-id-card" aria-label="Join temporary chatroom with Room ID">
          <div class="temp-join-id-head">
            <div>
              <h3 class="temp-join-id-title">Join with Room ID</h3>
              <p class="temp-join-id-desc">Enter a Room ID (for example <span class="temp-inline-code">TC-77A0CA</span>) or paste an invitation link.</p>
            </div>
          </div>
          <form class="temp-join-id-form" id="dash-join-id-form">
            <input
              id="dash-join-id-input"
              type="text"
              class="text-input temp-code-input"
              placeholder="Enter Room ID (TC-77A0CA) or link..."
              maxlength="240"
              autocomplete="off"
              autocapitalize="characters"
            />
            <button type="submit" class="btn btn-sage" id="dash-join-id-btn" style="min-height:44px;">
              ${icon('arrowRight')}
              <span>Join Room</span>
            </button>
            <div id="dash-join-id-error" class="temp-join-id-err" aria-live="polite"></div>
          </form>
        </section>

        ${entries.length > 0 ? `
          <div class="temp-rooms-list" aria-label="Active temporary rooms">
            ${entries.map(({ room, isCreator }) => {
              const inviteToken = getStoredInviteToken(room.roomId);
              const inviteUrl = inviteToken ? buildTempInviteUrl(inviteToken) : '';
              const participants = Array.isArray(room.participants) ? room.participants : [];
              const isWaiting = participants.length < (room.maxParticipants || 2);
              const onlineCount = participants.filter((p) => p.online).length;

              return `
                <article class="temp-invite-card" data-temp-room-card="${escapeHtml(room.roomId)}">
                  <div class="temp-invite-head">
                    <div class="temp-invite-head-top">
                      ${renderRoomIdPill(room.shortCode)}
                      <span class="temp-timer-pill" title="Remaining room lifetime">
                        ${icon('clock')}
                        <span data-temp-countdown="${escapeHtml(room.expiresAt)}">${formatCountdown(room.expiresAt)}</span>
                      </span>
                    </div>
                    <span class="temp-status-pill ${isWaiting ? 'is-waiting' : ''}">
                      <span class="temp-live-dot"></span>
                      <span>${isWaiting ? 'Waiting for guest' : `${onlineCount}/${participants.length} Online`}</span>
                    </span>
                  </div>

                  <div class="temp-participants-strip">
                    <div class="temp-participants-avatars">
                      ${participants.map((p) => `
                        <span class="temp-participant-chip">
                          ${renderParticipantAvatar(p.displayName, p.avatar, p.online, true)}
                          <span>${escapeHtml(p.displayName)}${p.role === 'creator' ? ' (Host)' : p.isGuest ? ' (Guest)' : ''}</span>
                        </span>
                      `).join('')}
                    </div>
                    <span style="font-size:12px;font-weight:700;color:var(--text-secondary);">
                      ${participants.length}/${room.maxParticipants || 2} participants
                    </span>
                  </div>

                  ${inviteUrl ? `
                    <div class="temp-url-box">
                      <input
                        type="text"
                        readonly
                        class="temp-url-input"
                        value="${escapeHtml(inviteUrl)}"
                        aria-label="Temporary chat invitation link"
                      />
                      <button type="button" class="btn btn-secondary btn-sm" data-temp-copy="${escapeHtml(room.roomId)}">
                        ${icon('copy')}
                        <span>Copy Link</span>
                      </button>
                    </div>
                  ` : ''}

                  <div class="temp-invite-actions">
                    <div class="temp-invite-left-btns">
                      <button type="button" class="btn btn-primary" data-temp-open="${escapeHtml(room.roomId)}">
                        ${icon('messageSquare')}
                        <span>Open Chatroom</span>
                      </button>
                      ${inviteUrl ? `
                        <button type="button" class="btn btn-secondary" data-temp-share="${escapeHtml(room.roomId)}">
                          ${icon('share')}
                          <span>${hasNativeShare ? 'Share' : 'Share Modal'}</span>
                        </button>
                      ` : ''}
                    </div>
                    ${isCreator ? `
                      <div class="temp-invite-right-btns">
                        <button type="button" class="btn btn-danger-soft" data-temp-end="${escapeHtml(room.roomId)}">
                          ${icon('trash')}
                          <span>End &amp; Delete Chat</span>
                        </button>
                      </div>
                    ` : ''}
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="empty-state temp-empty-rooms">
            <div class="empty-state-icon">${icon('link')}</div>
            <h3>No Active Temporary Rooms</h3>
            <p>
              Click <strong>Create Temporary Chat</strong> above to generate a secure invitation link and start chatting in seconds.
            </p>
          </div>
        `}
      </div>
    </div>
  `;

  dashboardTimerInterval = setInterval(() => {
    if (!container.isConnected) {
      stopDashboardTimer();
      return;
    }
    updateLiveCountdowns(container);
  }, 1000);

  container.querySelectorAll('[data-temp-lifetime]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedLifetimeMinutes = Number(btn.getAttribute('data-temp-lifetime')) || 60;
      renderTemporaryDashboard(container, { onOpenRoom, onStateChanged });
    });
  });

  container.querySelector('#create-temp-chat-btn')?.addEventListener('click', async () => {
    if (state.tempLoading) return;
    state.tempLoading = true;
    renderTemporaryDashboard(container, { onOpenRoom, onStateChanged });

    try {
      const res = await temporaryRoomsApi.create({ lifetimeMinutes: selectedLifetimeMinutes });
      if (res?.room?.roomId) {
        setStoredInviteToken(res.room.roomId, res.inviteToken);
        setStoredTempSession(res.room.roomId, res.sessionToken);
        state.temporaryRooms = [
          { room: res.room, isCreator: true, participantId: res.participant?.participantId || null },
          ...(state.temporaryRooms || []).filter((r) => r.room?.roomId !== res.room.roomId)
        ];
        showToast(`Temporary room ${res.room.shortCode} created!`, 'success');
        onStateChanged?.();
        openShareInviteModal({
          room: res.room,
          inviteUrl: buildTempInviteUrl(res.inviteToken),
          onOpenRoom: () => onOpenRoom?.({ roomId: res.room.roomId, inviteToken: res.inviteToken })
        });
      }
    } catch (err) {
      showToast(err.message || 'Unable to create temporary room.', 'error');
    } finally {
      state.tempLoading = false;
      renderTemporaryDashboard(container, { onOpenRoom, onStateChanged });
    }
  });

  const roomMap = new Map(entries.map((entry) => [entry.room.roomId, entry]));

  bindCopyIdButtons(container);

  bindRoomIdLookupForm(container.querySelector('#dash-join-id-form'), {
    inputSelector: '#dash-join-id-input',
    buttonSelector: '#dash-join-id-btn',
    errorSelector: '#dash-join-id-error',
    onSuccess: ({ inviteToken, code }) => {
      onOpenRoom?.({ inviteToken, code });
    }
  });

  container.querySelectorAll('.temp-url-input').forEach((input) => {
    input.addEventListener('focus', () => input.select());
  });

  container.querySelectorAll('[data-temp-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rId = btn.getAttribute('data-temp-copy');
      const token = getStoredInviteToken(rId);
      copyTextWithFeedback(buildTempInviteUrl(token), btn);
    });
  });

  container.querySelectorAll('[data-temp-share]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rId = btn.getAttribute('data-temp-share');
      const entry = roomMap.get(rId);
      const token = getStoredInviteToken(rId);
      const url = buildTempInviteUrl(token);
      if (!entry || !url) return;
      if (hasNativeShare) {
        shareInviteUrl({ url, shortCode: entry.room.shortCode, creatorName: entry.room.creatorName });
      } else {
        openShareInviteModal({
          room: entry.room,
          inviteUrl: url,
          onOpenRoom: () => onOpenRoom?.({ roomId: rId, inviteToken: token })
        });
      }
    });
  });

  container.querySelectorAll('[data-temp-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rId = btn.getAttribute('data-temp-open');
      const token = getStoredInviteToken(rId);
      onOpenRoom?.({ roomId: rId, inviteToken: token });
    });
  });

  container.querySelectorAll('[data-temp-end]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rId = btn.getAttribute('data-temp-end');
      const ok = await showConfirm({
        title: 'End & Delete Temporary Chat?',
        message: 'Every message and participant session in this room will be permanently destroyed right now, and the invitation link will stop working.',
        confirmLabel: 'End & Delete Chat',
        danger: true
      });
      if (!ok) return;

      try {
        await temporaryRoomsApi.end(rId);
        clearStoredTempSession(rId);
        clearStoredInviteToken(rId);
        state.temporaryRooms = (state.temporaryRooms || []).filter((e) => e.room?.roomId !== rId);
        showToast('Temporary chat ended and permanently deleted.', 'success');
        onStateChanged?.();
        renderTemporaryDashboard(container, { onOpenRoom, onStateChanged });
      } catch (err) {
        if (err.status === 404 || err.status === 410) {
          clearStoredTempSession(rId);
          clearStoredInviteToken(rId);
          state.temporaryRooms = (state.temporaryRooms || []).filter((e) => e.room?.roomId !== rId);
          onStateChanged?.();
          renderTemporaryDashboard(container, { onOpenRoom, onStateChanged });
        } else {
          showToast(err.message || 'Unable to end temporary room.', 'error');
        }
      }
    });
  });
}

// ==========================================================================
// STANDALONE "JOIN BY ROOM ID" ENTRY PAGE (#/join-temp)
// ==========================================================================
export function renderJoinByCodePage(root, { onResolved, onBack } = {}) {
  if (!root) return;
  const isAuth = Boolean(state.isAuthenticated);

  root.innerHTML = `
    <div class="temp-screen-page">
      <div class="temp-join-shell">
        <div class="temp-join-topbar">
          <button type="button" class="btn btn-secondary btn-sm" id="temp-entry-back-btn">
            ${icon('arrowLeft')}
            <span>${isAuth ? 'Back to Chats' : 'Back to Home'}</span>
          </button>
          <button type="button" class="icon-btn theme-toggle-btn" data-theme-toggle aria-label="Toggle color theme"></button>
        </div>

        <section class="temp-join-card" aria-label="Join temporary chatroom with Room ID">
          <div class="temp-join-header">
            <div class="temp-join-icon">
              ${icon('key')}
            </div>
            <h1 class="temp-join-title">Join Temporary Chat</h1>
            <p class="temp-join-subtitle">
              Enter the Room ID shared by your host (like <span class="temp-inline-code">TC-77A0CA</span>) or paste an invitation link—no account needed.
            </p>
          </div>

          <form id="standalone-join-id-form" class="stack-md">
            <div id="standalone-join-id-error" aria-live="polite"></div>

            <div class="field-group">
              <label class="field-label" for="standalone-join-id-input">Room ID or Invitation Link</label>
              <input
                id="standalone-join-id-input"
                type="text"
                required
                maxlength="240"
                class="text-input temp-code-input"
                placeholder="TC-77A0CA or https://..."
                autocomplete="off"
                autocapitalize="characters"
              />
            </div>

            <button type="submit" class="btn btn-primary" id="standalone-join-id-btn" style="min-height:46px;">
              ${icon('arrowRight')}
              <span>Continue to Chatroom</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  `;
  syncThemeToggleButtons();

  root.querySelector('#temp-entry-back-btn')?.addEventListener('click', () => onBack?.());
  root.querySelector('#standalone-join-id-input')?.focus();

  bindRoomIdLookupForm(root.querySelector('#standalone-join-id-form'), {
    inputSelector: '#standalone-join-id-input',
    buttonSelector: '#standalone-join-id-btn',
    errorSelector: '#standalone-join-id-error',
    onSuccess: (resolved) => onResolved?.(resolved)
  });
}

// ==========================================================================
// STANDALONE TEMPORARY ROOM VIEW (Join Screen + Real-Time Chat + End Screen)
// ==========================================================================
export function unmountTemporaryRoomView() {
  if (!activeMount) return;
  const ctx = activeMount;
  activeMount = null;

  clearInterval(ctx.countdownTimer);
  clearTimeout(ctx.typingStopTimer);
  if (ctx.documentClickHandler) {
    document.removeEventListener('click', ctx.documentClickHandler);
  }
  if (ctx.socket) {
    ctx.socket.disconnect();
    ctx.socket = null;
  }
}

export async function mountTemporaryRoomView(
  root,
  { token = '', roomId = '', code = '', onExitToWorkspace, onExitHome } = {}
) {
  if (!root) return;
  unmountTemporaryRoomView();

  const ctx = {
    root,
    token: (token || '').trim(),
    roomId: (roomId || '').trim(),
    code: (code || '').trim(),
    phase: 'loading', // 'loading' | 'join' | 'chat' | 'ended' | 'expired' | 'full' | 'invalid' | 'left'
    statusMessage: '',
    room: null,
    viewer: null,
    selfParticipant: null,
    sessionToken: '',
    messages: [],
    typingPeer: null,
    socket: null,
    socketConnected: false,
    emojiPickerOpen: false,
    draft: '',
    countdownTimer: null,
    typingStopTimer: null,
    lastTypingEmitAt: 0,
    documentClickHandler: null
  };
  activeMount = ctx;

  const isCurrent = () => activeMount === ctx;

  function clearRoomLocalData() {
    if (ctx.roomId) {
      clearStoredTempSession(ctx.roomId);
      clearStoredInviteToken(ctx.roomId);
      state.temporaryRooms = (state.temporaryRooms || []).filter((e) => e.room?.roomId !== ctx.roomId);
    }
    ctx.messages = [];
    ctx.draft = '';
    ctx.sessionToken = '';
    ctx.emojiPickerOpen = false;
  }

  function renderTerminalScreen(kind, title, description) {
    const canReturnToApp = Boolean(state.isAuthenticated && typeof onExitToWorkspace === 'function');
    const isDanger = kind === 'ended' || kind === 'expired' || kind === 'invalid';

    ctx.root.innerHTML = `
      <div class="temp-screen-page">
        <div class="temp-join-shell">
          <div class="temp-join-topbar">
            <button type="button" class="btn btn-secondary btn-sm" id="temp-terminal-back-btn">
              ${icon('arrowLeft')}
              <span>${canReturnToApp ? 'Back to Chats' : 'Candy Chat Home'}</span>
            </button>
            <button type="button" class="icon-btn theme-toggle-btn" data-theme-toggle aria-label="Toggle color theme"></button>
          </div>

          <section class="temp-join-card" aria-label="Temporary room status">
            <div class="temp-join-header">
              <div class="temp-join-icon ${isDanger ? 'is-danger' : ''}">
                ${icon(kind === 'expired' ? 'clock' : kind === 'full' ? 'users' : kind === 'left' ? 'logOut' : 'alertCircle')}
              </div>
              <h1 class="temp-join-title">${escapeHtml(title)}</h1>
              <p class="temp-join-subtitle">${escapeHtml(description)}</p>
            </div>

            <div style="display:flex;flex-direction:column;gap:10px;">
              ${kind === 'left' && (ctx.token || ctx.code) ? `
                <button type="button" class="btn btn-primary" id="temp-rejoin-link-btn" style="min-height:44px;">
                  ${icon('refresh')}
                  <span>Rejoin Temporary Chat</span>
                </button>
              ` : ''}
              <button type="button" class="btn ${kind === 'left' && (ctx.token || ctx.code) ? 'btn-secondary' : 'btn-primary'}" id="temp-terminal-primary-btn" style="min-height:44px;">
                ${icon(canReturnToApp ? 'messageSquare' : 'arrowLeft')}
                <span>${canReturnToApp ? 'Return to Candy Chat' : 'Go to Home Page'}</span>
              </button>
            </div>
          </section>
        </div>
      </div>
    `;
    syncThemeToggleButtons();

    const exitAction = () => {
      unmountTemporaryRoomView();
      if (canReturnToApp) onExitToWorkspace();
      else onExitHome?.();
    };
    ctx.root.querySelector('#temp-terminal-back-btn')?.addEventListener('click', exitAction);
    ctx.root.querySelector('#temp-terminal-primary-btn')?.addEventListener('click', exitAction);
    ctx.root.querySelector('#temp-rejoin-link-btn')?.addEventListener('click', () => {
      initFromLocation();
    });
  }

  function renderJoinScreen() {
    const room = ctx.room;
    const isAuth = Boolean(state.isAuthenticated);
    const defaultName = (ctx.viewer?.displayName || (isAuth ? state.myName : '') || '').trim();
    const canReturnToApp = Boolean(state.isAuthenticated && typeof onExitToWorkspace === 'function');

    ctx.root.innerHTML = `
      <div class="temp-screen-page">
        <div class="temp-join-shell">
          <div class="temp-join-topbar">
            <button type="button" class="btn btn-secondary btn-sm" id="temp-join-back-btn">
              ${icon('arrowLeft')}
              <span>${canReturnToApp ? 'Back to Chats' : 'Back to Home'}</span>
            </button>
            <button type="button" class="icon-btn theme-toggle-btn" data-theme-toggle aria-label="Toggle color theme"></button>
          </div>

          <section class="temp-join-card" aria-label="Join Temporary Chatroom">
            <div class="temp-join-header">
              <div class="temp-join-icon">
                ${icon('shieldCheck')}
              </div>
              <h1 class="temp-join-title">Temporary Chatroom</h1>
              <p class="temp-join-subtitle">
                Invited by <strong>${escapeHtml(room.creatorName)}</strong>. Messages vanish permanently when the creator ends the session or the timer expires.
              </p>
            </div>

            <div class="temp-meta-grid">
              <div class="temp-meta-tile">
                <span class="temp-meta-label">Room ID</span>
                <div class="temp-meta-value-row">
                  <span class="temp-meta-value" style="font-family:var(--font-mono);">${escapeHtml(room.shortCode)}</span>
                  <button type="button" class="temp-meta-copy-btn" data-temp-copy-id="${escapeHtml(room.shortCode)}" title="Copy Room ID" aria-label="Copy Room ID ${escapeHtml(room.shortCode)}">
                    <span class="temp-room-id-copy">${icon('copy')}</span>
                  </button>
                </div>
              </div>
              <div class="temp-meta-tile">
                <span class="temp-meta-label">Participants</span>
                <span class="temp-meta-value">${room.participantCount} / ${room.maxParticipants} joined</span>
              </div>
            </div>

            <div class="auth-banner is-sage">
              ${icon('clock')}
              <div>
                Auto-deletes in <strong data-temp-countdown="${escapeHtml(room.expiresAt)}">${formatCountdown(room.expiresAt)}</strong> • ${isAuth ? `Signed in as <strong>${escapeHtml(state.myName)}</strong>` : 'Joining as a private guest (no account needed)'}
              </div>
            </div>

            <form id="temp-join-form" class="stack-md">
              <div id="temp-join-error-host" aria-live="polite"></div>

              ${isAuth ? '' : `
                <div class="field-group">
                  <label class="field-label" for="temp-guest-name-input">Your Display Name</label>
                  <input
                    id="temp-guest-name-input"
                    type="text"
                    required
                    maxlength="40"
                    class="text-input"
                    placeholder="Enter how you appear in this room..."
                    value="${escapeHtml(defaultName)}"
                    autocomplete="nickname"
                  />
                </div>
              `}

              <button type="submit" class="btn btn-primary" id="temp-join-submit-btn" style="min-height:46px;">
                ${icon('arrowRight')}
                <span>Join Chat</span>
              </button>
            </form>
          </section>
        </div>
      </div>
    `;
    syncThemeToggleButtons();
    bindCopyIdButtons(ctx.root);

    ctx.root.querySelector('#temp-join-back-btn')?.addEventListener('click', () => {
      unmountTemporaryRoomView();
      if (canReturnToApp) onExitToWorkspace();
      else onExitHome?.();
    });

    const form = ctx.root.querySelector('#temp-join-form');
    const nameInput = ctx.root.querySelector('#temp-guest-name-input');
    const errHost = ctx.root.querySelector('#temp-join-error-host');
    const submitBtn = ctx.root.querySelector('#temp-join-submit-btn');

    nameInput?.focus();

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const guestName = isAuth ? state.myName : (nameInput?.value || '').trim();
      if (!isAuth && !guestName) {
        if (errHost) {
          errHost.innerHTML = `<div class="auth-banner is-error">${icon('alertCircle')}<div>Please enter a display name to join.</div></div>`;
        }
        return;
      }

      if (errHost) errHost.innerHTML = '';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="spinner spinner-sm"></span><span>Joining Room...</span>';
      }

      try {
        const storedSession = getStoredTempSession(room.roomId);
        const res = ctx.token
          ? await temporaryRoomsApi.join(ctx.token, {
            displayName: guestName,
            sessionToken: storedSession
          })
          : await temporaryRoomsApi.joinByIdentifier(ctx.code || room.shortCode || room.roomId, {
            displayName: guestName,
            sessionToken: storedSession
          });
        if (!isCurrent()) return;
        enterChatroomState(res);
      } catch (err) {
        if (!isCurrent()) return;
        const code = err?.data?.code;
        if (code === 'TEMP_ROOM_ENDED_OR_NOT_FOUND' || err.status === 404) {
          clearRoomLocalData();
          ctx.phase = 'ended';
          render();
          return;
        }
        if (code === 'TEMP_ROOM_EXPIRED' || err.status === 410) {
          clearRoomLocalData();
          ctx.phase = 'expired';
          render();
          return;
        }
        if (code === 'TEMP_ROOM_FULL' || err.status === 409) {
          ctx.phase = 'full';
          ctx.statusMessage = err.message;
          render();
          return;
        }
        if (errHost) {
          errHost.innerHTML = `<div class="auth-banner is-error">${icon('alertCircle')}<div>${escapeHtml(err.message || 'Unable to join room.')}</div></div>`;
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = `${icon('arrowRight')}<span>Join Chat</span>`;
        }
      }
    });
  }

  function renderMessagesArea() {
    const scrollEl = ctx.root.querySelector('#temp-messages-scroll');
    if (!scrollEl) return;

    const myParticipantId = ctx.selfParticipant?.participantId;
    const msgs = ctx.messages || [];

    if (msgs.length === 0 && !ctx.typingPeer) {
      scrollEl.innerHTML = `
        <div class="temp-empty-thread">
          <div class="empty-state-icon">${icon('shieldCheck')}</div>
          <h3 style="font-size:16px;font-weight:700;">Temporary Room Ready</h3>
          <p style="font-size:13px;color:var(--text-secondary);line-height:1.55;">
            Messages here stay strictly inside this ephemeral session and vanish forever when the room closes.
          </p>
        </div>
      `;
      return;
    }

    const rowsHtml = msgs.map((m) => {
      const mine = Boolean(myParticipantId && m.senderId === myParticipantId);
      const emojiOnly = m.content && isEmojiOnlyMessage(m.content);
      return `
        <article class="message-row ${mine ? 'is-me' : 'is-other'}" data-temp-msg-id="${escapeHtml(m.id)}">
          ${!mine ? `<span class="message-sender-label">${escapeHtml(m.senderName || 'Participant')}</span>` : ''}
          <div class="message-cluster">
            ${renderParticipantAvatar(m.senderName, m.avatar, true, false)}
            <div class="message-bubble-wrap">
              <div class="message-bubble">
                <div class="message-text ${emojiOnly ? 'is-emoji-only' : ''}">${escapeHtml(m.content)}</div>
              </div>
            </div>
          </div>
          <div class="message-meta-row">
            <span class="message-time">${escapeHtml(m.time || '')}</span>
          </div>
        </article>
      `;
    }).join('');

    const typingHtml = ctx.typingPeer ? `
      <div class="typing-row">
        ${renderParticipantAvatar(ctx.typingPeer.displayName, '', true, false)}
        <div class="typing-bubble" aria-label="${escapeHtml(ctx.typingPeer.displayName)} is typing">
          <span class="typing-dot"></span>
          <span class="typing-dot"></span>
          <span class="typing-dot"></span>
        </div>
      </div>
    ` : '';

    scrollEl.innerHTML = rowsHtml + typingHtml;
    scrollEl.scrollTop = scrollEl.scrollHeight;
  }

  function renderHeaderState() {
    const headerHost = ctx.root.querySelector('#temp-room-header');
    const stripHost = ctx.root.querySelector('#temp-session-strip');
    const reconnectHost = ctx.root.querySelector('#temp-reconnect-host');
    if (!headerHost || !ctx.room) return;

    const room = ctx.room;
    const myParticipantId = ctx.selfParticipant?.participantId;
    const isCreator = ctx.selfParticipant?.role === 'creator';
    const participants = Array.isArray(room.participants) ? room.participants : [];
    const peer = participants.find((p) => p.participantId !== myParticipantId) || null;
    const onlineCount = participants.filter((p) => p.online).length;
    const inviteToken = ctx.token || getStoredInviteToken(room.roomId);
    const inviteUrl = inviteToken ? buildTempInviteUrl(inviteToken) : '';

    const statusText = ctx.typingPeer
      ? `${ctx.typingPeer.displayName} is typing...`
      : peer
        ? `${peer.displayName} • ${peer.online ? 'Online' : 'Offline (60s reconnect window)'}`
        : 'Waiting for invited participant...';

    headerHost.innerHTML = `
      <div class="temp-room-header-left">
        <button type="button" class="btn btn-secondary btn-sm temp-leave-btn" id="temp-leave-room-btn" title="Leave temporary room" aria-label="Leave temporary room">
          ${icon('logOut')}
          <span class="btn-label-mobile-hide">Leave Room</span>
        </button>

        <div class="temp-room-title-block">
          <div class="temp-room-title-row">
            <h2 class="temp-room-name">Temporary Chat</h2>
            ${renderRoomIdPill(room.shortCode, 'is-compact temp-room-id-desktop', 'ID')}
          </div>
          <div class="temp-room-sub">
            <span class="${peer?.online ? 'chat-peer-status is-online' : ''}" style="display:inline-flex;align-items:center;gap:5px;">
              ${peer?.online ? '<span class="inline-status-dot"></span>' : ''}
              <span>${escapeHtml(statusText)}</span>
            </span>
          </div>
        </div>
      </div>

      <div class="temp-room-header-right">
        ${participants.map((p) => `
          <span class="temp-peer-pill" title="${escapeHtml(p.displayName)} (${p.online ? 'Online' : 'Offline'})">
            ${renderParticipantAvatar(p.displayName, p.avatar, p.online, true)}
            <span>${escapeHtml(p.displayName)}</span>
          </span>
        `).join('')}

        ${isCreator && inviteUrl ? `
          <button type="button" class="btn btn-secondary btn-sm" id="temp-header-share-btn" title="Share invitation link">
            ${icon('share')}
            <span class="btn-label-desktop">Invite</span>
          </button>
        ` : ''}

        <button type="button" class="icon-btn theme-toggle-btn" data-theme-toggle aria-label="Toggle color theme"></button>

        ${isCreator ? `
          <button type="button" class="btn btn-danger-soft btn-sm" id="temp-end-room-btn" title="End and permanently delete this chat">
            ${icon('trash')}
            <span class="btn-label-desktop">End &amp; Delete Chat</span>
          </button>
        ` : ''}
      </div>
    `;
    syncThemeToggleButtons();

    if (stripHost) {
      stripHost.innerHTML = `
        <span class="temp-session-strip-left">
          ${renderRoomIdPill(room.shortCode, 'is-compact temp-room-id-mobile', 'ID')}
          <span class="temp-strip-status">
            <span class="temp-live-dot" style="color:var(--success);"></span>
            <span class="temp-strip-text-desktop">Temporary Session • ${participants.length}/${room.maxParticipants} Participants (${onlineCount} online)</span>
            <span class="temp-strip-text-mobile">${participants.length}/${room.maxParticipants} • ${onlineCount} online</span>
          </span>
        </span>
        <span class="temp-timer-pill temp-strip-timer" style="padding:2px 9px;font-size:11.5px;">
          ${icon('clock')}
          <span data-temp-countdown="${escapeHtml(room.expiresAt)}">${formatCountdown(room.expiresAt)}</span>
        </span>
      `;
    }

    bindCopyIdButtons(headerHost);
    bindCopyIdButtons(stripHost);

    if (reconnectHost) {
      reconnectHost.innerHTML = !ctx.socketConnected
        ? `
          <div class="temp-reconnect-banner" role="status">
            ${icon('wifiOff')}
            <span>Reconnecting to temporary chatroom... Your room stays open during the 60s reconnect grace window.</span>
          </div>
        `
        : '';
    }

    headerHost.querySelector('#temp-leave-room-btn')?.addEventListener('click', () => {
      handleLeaveRoom();
    });

    headerHost.querySelector('#temp-header-share-btn')?.addEventListener('click', () => {
      openShareInviteModal({ room: ctx.room, inviteUrl });
    });

    headerHost.querySelector('#temp-end-room-btn')?.addEventListener('click', () => {
      handleEndRoom();
    });
  }

  function updateEmojiPickerHost() {
    const host = ctx.root.querySelector('#temp-emoji-picker-host');
    const btn = ctx.root.querySelector('#temp-emoji-toggle-btn');
    if (!host) return;
    btn?.classList.toggle('is-active', ctx.emojiPickerOpen);

    if (!ctx.emojiPickerOpen) {
      host.innerHTML = '';
      return;
    }

    renderEmojiPicker(host, {
      onSelect: (emoji) => {
        const textarea = ctx.root.querySelector('#temp-composer-textarea');
        if (!textarea) return;
        const start = textarea.selectionStart ?? textarea.value.length;
        const end = textarea.selectionEnd ?? textarea.value.length;
        const nextVal = textarea.value.slice(0, start) + emoji + textarea.value.slice(end);
        textarea.value = nextVal;
        ctx.draft = nextVal;
        const cursor = start + emoji.length;
        textarea.focus();
        textarea.setSelectionRange(cursor, cursor);
        resizeComposerTextarea(textarea);
        syncSendButtonState();
      },
      onClose: () => {
        ctx.emojiPickerOpen = false;
        updateEmojiPickerHost();
      }
    });
  }

  function resizeComposerTextarea(textarea) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 120)}px`;
  }

  function syncSendButtonState() {
    const textarea = ctx.root.querySelector('#temp-composer-textarea');
    const sendBtn = ctx.root.querySelector('#temp-send-btn');
    if (sendBtn && textarea) {
      sendBtn.disabled = !textarea.value.trim();
    }
  }

  function sendTemporaryMessage() {
    const textarea = ctx.root.querySelector('#temp-composer-textarea');
    if (!textarea || !ctx.room || !ctx.selfParticipant) return;
    const content = textarea.value;
    if (!content.trim()) return;

    const msgId = `tmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date();
    const optimisticMsg = {
      id: msgId,
      roomId: ctx.room.roomId,
      senderId: ctx.selfParticipant.participantId,
      senderName: ctx.selfParticipant.displayName,
      avatar: ctx.selfParticipant.avatar || '',
      content,
      timestamp: now.toISOString(),
      time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    ctx.messages = [...ctx.messages, optimisticMsg];
    ctx.draft = '';
    textarea.value = '';
    ctx.emojiPickerOpen = false;
    resizeComposerTextarea(textarea);
    syncSendButtonState();
    updateEmojiPickerHost();
    renderMessagesArea();

    ctx.socket?.emit('temporary_stop_typing', { roomId: ctx.room.roomId });
    clearTimeout(ctx.typingStopTimer);

    ctx.socket?.emit('temporary_send_message', {
      roomId: ctx.room.roomId,
      id: msgId,
      content,
      time: optimisticMsg.time
    }, (ack) => {
      if (!isCurrent()) return;
      if (ack && !ack.ok) {
        if (ack.code === 'TEMP_ROOM_ENDED_OR_NOT_FOUND') {
          clearRoomLocalData();
          ctx.phase = 'ended';
          render();
          return;
        }
        if (ack.code === 'TEMP_ROOM_EXPIRED') {
          clearRoomLocalData();
          ctx.phase = 'expired';
          render();
          return;
        }
        showToast(ack.message || 'Message failed to deliver.', 'error');
      }
    });
  }

  function handleLeaveRoom() {
    if (ctx.socket && ctx.roomId) {
      ctx.socket.emit('temporary_room_leave', { roomId: ctx.roomId });
    }
    if (ctx.selfParticipant?.role !== 'creator') {
      clearStoredTempSession(ctx.roomId);
    }
    const canReturn = Boolean(state.isAuthenticated && typeof onExitToWorkspace === 'function');
    if (canReturn) {
      unmountTemporaryRoomView();
      onExitToWorkspace();
    } else {
      if (ctx.socket) {
        ctx.socket.disconnect();
        ctx.socket = null;
      }
      ctx.phase = 'left';
      render();
    }
  }

  let endingInProgress = false;

  async function handleEndRoom() {
    if (!ctx.roomId || endingInProgress || ctx.phase === 'ended') return;
    const ok = await showConfirm({
      title: 'End & Delete Temporary Chat?',
      message: 'This will permanently erase all temporary messages, disconnect both participants immediately, and invalidate the invitation link.',
      confirmLabel: 'End & Delete Chat',
      danger: true
    });
    if (!ok || !isCurrent() || endingInProgress || ctx.phase === 'ended') return;

    endingInProgress = true;
    try {
      await temporaryRoomsApi.end(ctx.roomId);
      if (!isCurrent()) return;
      clearRoomLocalData();
      if (ctx.socket) {
        ctx.socket.disconnect();
        ctx.socket = null;
      }
      if (ctx.phase !== 'ended') {
        ctx.phase = 'ended';
        showToast('This temporary chat has ended.', 'info');
        render();
      }
    } catch (err) {
      if (!isCurrent()) return;
      if (err.status === 404 || err.status === 410) {
        clearRoomLocalData();
        if (ctx.phase !== 'ended') {
          ctx.phase = 'ended';
          render();
        }
      } else {
        showToast(err.message || 'Unable to end temporary room.', 'error');
      }
    } finally {
      endingInProgress = false;
    }
  }

  function renderChatScreen() {
    ctx.root.innerHTML = `
      <div class="temp-room-page">
        <div class="temp-room-frame">
          <header class="temp-room-header" id="temp-room-header"></header>
          <div class="temp-session-strip" id="temp-session-strip"></div>
          <div id="temp-reconnect-host"></div>
          <div class="temp-messages-scroll" id="temp-messages-scroll" role="log" aria-live="polite"></div>
          <div class="temp-composer-area">
            <div id="temp-emoji-picker-host"></div>
            <form class="composer-form" id="temp-composer-form">
              <button type="button" class="icon-btn" id="temp-emoji-toggle-btn" title="Insert emoji" aria-label="Open emoji picker">
                ${icon('smile')}
              </button>
              <textarea
                id="temp-composer-textarea"
                class="composer-textarea"
                rows="1"
                placeholder="Write a temporary message..."
              >${escapeHtml(ctx.draft)}</textarea>
              <button type="submit" class="composer-send-btn" id="temp-send-btn" aria-label="Send message">
                ${icon('send')}
              </button>
            </form>
          </div>
        </div>
      </div>
    `;

    renderHeaderState();
    renderMessagesArea();
    updateEmojiPickerHost();
    syncSendButtonState();

    const textarea = ctx.root.querySelector('#temp-composer-textarea');
    const emojiBtn = ctx.root.querySelector('#temp-emoji-toggle-btn');

    if (textarea) {
      resizeComposerTextarea(textarea);
      textarea.addEventListener('input', () => {
        ctx.draft = textarea.value;
        resizeComposerTextarea(textarea);
        syncSendButtonState();

        if (ctx.roomId && Date.now() - ctx.lastTypingEmitAt > 1100) {
          ctx.lastTypingEmitAt = Date.now();
          ctx.socket?.emit('temporary_typing', { roomId: ctx.roomId });
        }
        clearTimeout(ctx.typingStopTimer);
        ctx.typingStopTimer = setTimeout(() => {
          if (ctx.roomId) ctx.socket?.emit('temporary_stop_typing', { roomId: ctx.roomId });
        }, 1800);
      });

      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendTemporaryMessage();
        }
      });
    }

    ctx.root.querySelector('#temp-composer-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      sendTemporaryMessage();
    });

    emojiBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.emojiPickerOpen = !ctx.emojiPickerOpen;
      updateEmojiPickerHost();
    });

    if (!ctx.documentClickHandler) {
      ctx.documentClickHandler = (e) => {
        if (!isCurrent()) return;
        if (
          ctx.emojiPickerOpen &&
          !e.target.closest('#temp-emoji-picker-host') &&
          !e.target.closest('#temp-emoji-toggle-btn')
        ) {
          ctx.emojiPickerOpen = false;
          updateEmojiPickerHost();
        }
      };
      document.addEventListener('click', ctx.documentClickHandler);
    }
  }

  function connectTempSocket() {
    if (ctx.socket) {
      ctx.socket.disconnect();
      ctx.socket = null;
    }

    const authPayload = state.token
      ? { token: state.token, tempToken: ctx.sessionToken }
      : { tempToken: ctx.sessionToken };

    const s = io(getBackendUrl(), {
      auth: authPayload,
      reconnection: true,
      reconnectionAttempts: 12,
      reconnectionDelay: 1200
    });
    ctx.socket = s;

    const emitJoin = () => {
      s.emit('temporary_room_join', { sessionToken: ctx.sessionToken }, (ack) => {
        if (!isCurrent()) return;
        if (ack && !ack.ok) {
          clearRoomLocalData();
          ctx.phase = 'ended';
          ctx.statusMessage = ack.message || 'This temporary chat has ended.';
          render();
        }
      });
    };

    s.on('connect', () => {
      if (!isCurrent()) return;
      ctx.socketConnected = true;
      emitJoin();
      renderHeaderState();
    });

    s.on('disconnect', () => {
      if (!isCurrent()) return;
      ctx.socketConnected = false;
      ctx.typingPeer = null;
      renderHeaderState();
      renderMessagesArea();
    });

    s.on('connect_error', (err) => {
      if (!isCurrent()) return;
      ctx.socketConnected = false;
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('unauthorized') && !ctx.room) {
        clearRoomLocalData();
        ctx.phase = 'ended';
        render();
        return;
      }
      renderHeaderState();
    });

    s.on('temporary_room_joined', (payload = {}) => {
      if (!isCurrent()) return;
      if (payload.room) ctx.room = payload.room;
      if (payload.participant) ctx.selfParticipant = payload.participant;
      if (Array.isArray(payload.messages)) {
        const merged = [...ctx.messages];
        for (const msg of payload.messages) {
          if (!merged.some((m) => m.id === msg.id)) merged.push(msg);
        }
        ctx.messages = merged;
      }
      renderHeaderState();
      renderMessagesArea();
    });

    s.on('temporary_room_user_joined', (payload = {}) => {
      if (!isCurrent() || payload.roomId !== ctx.roomId) return;
      if (payload.room) {
        ctx.room = payload.room;
      } else if (Array.isArray(payload.participants) && ctx.room) {
        ctx.room = { ...ctx.room, participants: payload.participants, onlineCount: payload.onlineCount };
      }
      if (payload.participant?.participantId !== ctx.selfParticipant?.participantId) {
        showToast(`${payload.participant?.displayName || 'Participant'} joined the temporary chat.`, 'info', 2500);
      }
      renderHeaderState();
    });

    s.on('temporary_room_user_left', (payload = {}) => {
      if (!isCurrent() || payload.roomId !== ctx.roomId) return;
      if (payload.room) {
        ctx.room = payload.room;
      } else if (Array.isArray(payload.participants) && ctx.room) {
        ctx.room = { ...ctx.room, participants: payload.participants, onlineCount: payload.onlineCount };
      }
      if (ctx.typingPeer?.participantId === payload.participantId) {
        ctx.typingPeer = null;
      }
      if (payload.explicitLeave && payload.participantId !== ctx.selfParticipant?.participantId) {
        showToast(`${payload.displayName || 'Participant'} left the room.`, 'info', 2500);
      }
      renderHeaderState();
      renderMessagesArea();
    });

    s.on('temporary_receive_message', ({ roomId: incomingRoomId, message } = {}) => {
      if (!isCurrent() || incomingRoomId !== ctx.roomId || !message) return;
      if (ctx.messages.some((m) => m.id === message.id)) return;
      ctx.messages = [...ctx.messages, message];
      ctx.typingPeer = null;
      renderHeaderState();
      renderMessagesArea();
    });

    s.on('temporary_user_typing', ({ roomId: incomingRoomId, participantId, displayName } = {}) => {
      if (!isCurrent() || incomingRoomId !== ctx.roomId) return;
      if (participantId === ctx.selfParticipant?.participantId) return;
      ctx.typingPeer = { participantId, displayName: displayName || 'Participant' };
      renderHeaderState();
      renderMessagesArea();
    });

    s.on('temporary_user_stopped_typing', ({ roomId: incomingRoomId, participantId } = {}) => {
      if (!isCurrent() || incomingRoomId !== ctx.roomId) return;
      if (ctx.typingPeer?.participantId === participantId) {
        ctx.typingPeer = null;
        renderHeaderState();
        renderMessagesArea();
      }
    });

    s.on('temporary_room_ended', ({ roomId: endedRoomId, message } = {}) => {
      if (!isCurrent() || ctx.phase === 'ended' || (endedRoomId && endedRoomId !== ctx.roomId)) return;
      clearRoomLocalData();
      ctx.phase = 'ended';
      ctx.statusMessage = message || 'This temporary chat has ended.';
      showToast('This temporary chat has ended.', 'info');
      render();
    });

    s.on('temporary_room_expired', ({ roomId: expiredRoomId, message } = {}) => {
      if (!isCurrent() || ctx.phase === 'expired' || (expiredRoomId && expiredRoomId !== ctx.roomId)) return;
      clearRoomLocalData();
      ctx.phase = 'expired';
      ctx.statusMessage = message || 'This temporary chat has expired.';
      showToast('This temporary chat has expired.', 'info');
      render();
    });
  }

  function enterChatroomState(res) {
    ctx.room = res.room;
    ctx.roomId = res.room.roomId;
    ctx.selfParticipant = res.participant;
    ctx.sessionToken = res.sessionToken;
    ctx.messages = Array.isArray(res.messages) ? res.messages : [];
    ctx.phase = 'chat';
    setStoredTempSession(ctx.roomId, ctx.sessionToken);
    render();
    connectTempSocket();
  }

  function render() {
    if (!isCurrent()) return;
    if (ctx.phase === 'loading') {
      ctx.root.innerHTML = `
        <div class="boot-screen">
          <div class="boot-card">
            <img src="./assets/logo_.png" alt="Candy Chat" class="boot-logo" />
            <span class="spinner"></span>
            <p class="boot-text">Opening temporary chatroom...</p>
          </div>
        </div>
      `;
      return;
    }

    if (ctx.phase === 'join') {
      renderJoinScreen();
      return;
    }

    if (ctx.phase === 'chat') {
      renderChatScreen();
      return;
    }

    if (ctx.phase === 'ended') {
      renderTerminalScreen(
        'ended',
        'This temporary chat has ended.',
        ctx.statusMessage || 'All messages, session data, and invitation links for this room have been permanently deleted.'
      );
      return;
    }

    if (ctx.phase === 'expired') {
      renderTerminalScreen(
        'expired',
        'This temporary chat has expired.',
        ctx.statusMessage || 'This temporary chatroom reached the end of its lifetime and was permanently deleted.'
      );
      return;
    }

    if (ctx.phase === 'full') {
      renderTerminalScreen(
        'full',
        'Temporary Chatroom Full',
        ctx.statusMessage || 'This temporary room already has the maximum number of participants.'
      );
      return;
    }

    if (ctx.phase === 'left') {
      renderTerminalScreen(
        'left',
        'You Left the Temporary Chat',
        'Your guest tab left the conversation cleanly.'
      );
      return;
    }

    renderTerminalScreen(
      'invalid',
      'Invitation Unavailable',
      ctx.statusMessage || 'This temporary chat link is invalid, ended, or no longer exists.'
    );
  }

  async function initFromLocation() {
    ctx.phase = 'loading';
    render();

    try {
      // Creator or participant entering known room from workspace
      if (!ctx.token && ctx.roomId) {
        const res = await temporaryRoomsApi.resume(ctx.roomId);
        if (!isCurrent()) return;
        enterChatroomState(res);
        return;
      }

      if (!ctx.token && !ctx.code) {
        ctx.phase = 'invalid';
        render();
        return;
      }

      const info = ctx.token
        ? await temporaryRoomsApi.validateInvite(ctx.token)
        : await temporaryRoomsApi.lookup(ctx.code);
      if (!isCurrent()) return;

      ctx.room = info.room;
      ctx.roomId = info.room.roomId;
      ctx.viewer = info.viewer || {};

      // Auto-reconnect seamlessly if returning participant already holds an active scoped session
      const existingSession = getStoredTempSession(ctx.roomId);
      if (existingSession || ctx.viewer.isParticipant) {
        try {
          const res = ctx.token
            ? await temporaryRoomsApi.join(ctx.token, {
              displayName: ctx.viewer.displayName || state.myName || '',
              sessionToken: existingSession
            })
            : await temporaryRoomsApi.joinByIdentifier(ctx.code || ctx.roomId, {
              displayName: ctx.viewer.displayName || state.myName || '',
              sessionToken: existingSession
            });
          if (!isCurrent()) return;
          enterChatroomState(res);
          return;
        } catch {
          clearStoredTempSession(ctx.roomId);
        }
      }

      if (ctx.room.isFull && !ctx.viewer.isParticipant) {
        ctx.phase = 'full';
        render();
        return;
      }

      ctx.phase = 'join';
      render();
    } catch (err) {
      if (!isCurrent()) return;
      const code = err?.data?.code;
      clearRoomLocalData();
      if (code === 'TEMP_ROOM_EXPIRED' || err.status === 410) {
        ctx.phase = 'expired';
      } else if (code === 'TEMP_ROOM_ENDED_OR_NOT_FOUND' || err.status === 404) {
        ctx.phase = 'ended';
      } else {
        ctx.phase = 'invalid';
      }
      ctx.statusMessage = err.message;
      render();
    }
  }

  ctx.countdownTimer = setInterval(() => {
    if (!isCurrent()) {
      clearInterval(ctx.countdownTimer);
      return;
    }
    updateLiveCountdowns(ctx.root);
    if (ctx.room?.expiresAt && ctx.phase === 'chat' && new Date(ctx.room.expiresAt).getTime() <= Date.now()) {
      clearRoomLocalData();
      ctx.phase = 'expired';
      render();
    }
  }, 1000);

  await initFromLocation();
}
