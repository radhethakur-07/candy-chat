import { state, isMyMessage } from './state.js';
import { isEmojiOnlyMessage } from './emoji-data.js';
import { icon } from './icons.js';
import { escapeHtml, openModal, closeModal, showImageLightbox, showToast } from './ui.js';

function renderAvatarHtml(name, avatarUrl, sizeClass = 'avatar-sm') {
  const initial = (name || 'A').trim().charAt(0).toUpperCase() || 'A';
  if (avatarUrl) {
    return `<div class="avatar ${sizeClass}"><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" class="avatar-img" /></div>`;
  }
  return `<div class="avatar ${sizeClass}">${escapeHtml(initial)}</div>`;
}

function renderTranslationBlock(msg) {
  const tr = state.translationsByMsgId[msg.id];
  if (!tr) return '';

  if (tr.loading) {
    return `
      <div class="translation-card">
        <div class="translation-header">
          <span class="translation-meta">${icon('languages')} Translating to ${escapeHtml(tr.targetLanguage)}...</span>
        </div>
        <div class="skeleton" style="height:18px;width:85%;"></div>
      </div>
    `;
  }

  if (tr.error) {
    return `
      <div class="translation-card" style="background:var(--danger-bg);border-color:var(--danger-border);">
        <div class="translation-header">
          <span class="translation-meta" style="color:var(--danger-text);">${icon('alertCircle')} Translation failed</span>
          <button type="button" class="translation-toggle-btn" data-tr-dismiss="${escapeHtml(msg.id)}">Dismiss</button>
        </div>
        <div class="translation-body" style="color:var(--danger-text);">${escapeHtml(tr.error)}</div>
      </div>
    `;
  }

  const showingOriginal = Boolean(tr.showOriginal);
  return `
    <div class="translation-card">
      <div class="translation-header">
        <span class="translation-meta">
          ${icon('languages')}
          <span>${showingOriginal ? 'Original Text' : `Translated to ${escapeHtml(tr.targetLanguage)}`}</span>
        </span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button type="button" class="translation-toggle-btn" data-tr-toggle="${escapeHtml(msg.id)}">
            ${showingOriginal ? 'Show Translation' : 'Show Original'}
          </button>
          <button type="button" class="translation-toggle-btn" data-tr-dismiss="${escapeHtml(msg.id)}" aria-label="Hide translation">
            Hide
          </button>
        </div>
      </div>
      <div class="translation-body">${escapeHtml(showingOriginal ? msg.text : tr.translatedText)}</div>
    </div>
  `;
}

function openMobileMessageActionSheet(msg, mine, { onTranslate, onDelete }) {
  const hasText = Boolean(msg.text && msg.text.trim());
  openModal({
    title: 'Message Actions',
    iconName: 'moreVertical',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${hasText ? `
          <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:48px;" data-sheet-translate>
            ${icon('languages')}
            <span>Translate Message with AI</span>
          </button>
          <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:48px;" data-sheet-copy>
            ${icon('copy')}
            <span>Copy Text</span>
          </button>
        ` : ''}
        ${mine ? `
          <button type="button" class="btn btn-danger-soft" style="justify-content:flex-start;min-height:48px;" data-sheet-delete>
            ${icon('trash')}
            <span>Delete Message</span>
          </button>
        ` : ''}
      </div>
    `,
    onMount: (card) => {
      card.querySelector('[data-sheet-translate]')?.addEventListener('click', () => {
        closeModal();
        onTranslate(msg);
      });
      card.querySelector('[data-sheet-copy]')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(msg.text || '');
          showToast('Message copied to clipboard.', 'success', 2200);
        } catch {
          showToast('Unable to copy text.', 'error');
        }
        closeModal();
      });
      card.querySelector('[data-sheet-delete]')?.addEventListener('click', () => {
        closeModal();
        onDelete(msg);
      });
    }
  });
}

export function renderMessageStream(container, {
  messages,
  selectedChat,
  isLoading,
  typingUser,
  onTranslateMessage,
  onDeleteMessage,
  onRefreshState
}) {
  if (!container) return;

  if (isLoading && (!messages || messages.length === 0)) {
    container.innerHTML = `
      <div class="message-skeleton-list" aria-label="Loading messages">
        <div class="message-skeleton-row">
          <div class="skeleton" style="width:32px;height:32px;border-radius:99px;"></div>
          <div class="skeleton" style="width:55%;height:52px;border-radius:16px;"></div>
        </div>
        <div class="message-skeleton-row is-me">
          <div class="skeleton" style="width:45%;height:44px;border-radius:16px;"></div>
          <div class="skeleton" style="width:32px;height:32px;border-radius:99px;"></div>
        </div>
        <div class="message-skeleton-row">
          <div class="skeleton" style="width:32px;height:32px;border-radius:99px;"></div>
          <div class="skeleton" style="width:62%;height:64px;border-radius:16px;"></div>
        </div>
      </div>
    `;
    return;
  }

  if (!messages || messages.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="margin:auto;">
        <div class="empty-state-icon">${icon('messageSquare')}</div>
        <h3 class="empty-state-title">No messages yet</h3>
        <p class="empty-state-desc">
          Start the conversation with ${escapeHtml(selectedChat?.name || 'this contact')}. Send a greeting, share an emoji, or attach a file.
        </p>
      </div>
    `;
    return;
  }

  const rowsHtml = messages.map((msg) => {
    const mine = isMyMessage(msg);
    const senderDisplay = mine ? state.myName : (msg.senderName || selectedChat?.name || 'Contact');
    const avatarSrc = mine ? state.myProfilePic : (msg.avatar || selectedChat?.avatar || '');
    const hasText = Boolean(msg.text && msg.text.trim());
    const emojiOnly = hasText && !msg.attachment && isEmojiOnlyMessage(msg.text);
    const isMenuOpen = state.openMessageMenuId === msg.id;

    return `
      <article class="message-row ${mine ? 'is-me' : 'is-other'}" data-msg-id="${escapeHtml(msg.id)}">
        ${!mine ? `<span class="message-sender-label">${escapeHtml(senderDisplay)}</span>` : ''}
        <div class="message-cluster">
          ${renderAvatarHtml(senderDisplay, avatarSrc, 'avatar-sm')}
          <div class="message-bubble-wrap">
            <div class="message-bubble">
              ${msg.attachment ? `
                <div class="message-attachment">
                  ${msg.attachmentType === 'image' ? `
                    <img
                      src="${escapeHtml(msg.attachment)}"
                      alt="${escapeHtml(msg.fileName || 'Shared image')}"
                      class="message-image"
                      data-img-preview="${escapeHtml(msg.attachment)}"
                      data-img-title="${escapeHtml(msg.fileName || 'Shared image')}"
                    />
                  ` : `
                    <a
                      href="${escapeHtml(msg.attachment)}"
                      download="${escapeHtml(msg.fileName || 'attachment')}"
                      class="message-doc-link"
                    >
                      ${icon('fileText')}
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(msg.fileName || 'Download file')}</span>
                    </a>
                  `}
                </div>
              ` : ''}
              ${hasText ? `
                <p class="message-text ${emojiOnly ? 'is-emoji-only' : ''}">${escapeHtml(msg.text)}</p>
              ` : ''}
            </div>
            ${renderTranslationBlock(msg)}
          </div>

          <button
            type="button"
            class="message-action-trigger ${isMenuOpen ? 'is-open' : ''}"
            data-msg-menu-btn="${escapeHtml(msg.id)}"
            aria-label="Message actions"
            title="Message actions"
          >
            ${icon('moreVertical')}
          </button>

          ${isMenuOpen ? `
            <div class="message-popover-menu" role="menu">
              ${hasText ? `
                <button type="button" class="dropdown-item" data-msg-translate="${escapeHtml(msg.id)}">
                  ${icon('languages')}
                  <span>Translate</span>
                </button>
                <button type="button" class="dropdown-item" data-msg-copy="${escapeHtml(msg.id)}">
                  ${icon('copy')}
                  <span>Copy text</span>
                </button>
              ` : ''}
              ${mine ? `
                <button type="button" class="dropdown-item is-danger" data-msg-delete="${escapeHtml(msg.id)}">
                  ${icon('trash')}
                  <span>Delete</span>
                </button>
              ` : ''}
            </div>
          ` : ''}
        </div>
        <div class="message-meta-row">
          <span class="message-time">${escapeHtml(msg.time || '')}</span>
        </div>
      </article>
    `;
  }).join('');

  const typingHtml = typingUser ? `
    <div class="typing-row">
      ${renderAvatarHtml(typingUser.userName || selectedChat?.name, selectedChat?.avatar, 'avatar-sm')}
      <div class="typing-bubble" aria-label="${escapeHtml(typingUser.userName || 'User')} is typing">
        <span class="typing-dot"></span>
        <span class="typing-dot"></span>
        <span class="typing-dot"></span>
      </div>
    </div>
  ` : '';

  container.innerHTML = rowsHtml + typingHtml;

  // Bind message interactions
  const messageById = new Map(messages.map((m) => [m.id, m]));

  container.querySelectorAll('[data-img-preview]').forEach((img) => {
    img.addEventListener('click', () => {
      showImageLightbox(img.getAttribute('data-img-preview'), img.getAttribute('data-img-title'));
    });
  });

  container.querySelectorAll('[data-msg-menu-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-msg-menu-btn');
      const msg = messageById.get(id);
      if (!msg) return;

      if (window.innerWidth < 768) {
        state.openMessageMenuId = null;
        openMobileMessageActionSheet(msg, isMyMessage(msg), {
          onTranslate: onTranslateMessage,
          onDelete: onDeleteMessage
        });
        return;
      }

      state.openMessageMenuId = state.openMessageMenuId === id ? null : id;
      onRefreshState();
    });
  });

  container.querySelectorAll('[data-msg-translate]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-translate'));
      state.openMessageMenuId = null;
      onRefreshState();
      if (msg) onTranslateMessage(msg);
    });
  });

  container.querySelectorAll('[data-msg-copy]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-copy'));
      state.openMessageMenuId = null;
      onRefreshState();
      if (msg?.text) {
        try {
          await navigator.clipboard.writeText(msg.text);
          showToast('Message copied to clipboard.', 'success', 2200);
        } catch {
          showToast('Unable to copy text.', 'error');
        }
      }
    });
  });

  container.querySelectorAll('[data-msg-delete]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-delete'));
      state.openMessageMenuId = null;
      onRefreshState();
      if (msg) onDeleteMessage(msg);
    });
  });

  container.querySelectorAll('[data-tr-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-tr-toggle');
      const tr = state.translationsByMsgId[id];
      if (tr) {
        tr.showOriginal = !tr.showOriginal;
        onRefreshState();
      }
    });
  });

  container.querySelectorAll('[data-tr-dismiss]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-tr-dismiss');
      delete state.translationsByMsgId[id];
      onRefreshState();
    });
  });
}

export function scrollMessagesToBottom(container) {
  if (!container) return;
  container.scrollTop = container.scrollHeight;
}
