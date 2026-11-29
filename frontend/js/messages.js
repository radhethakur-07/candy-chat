import { state, isMyMessage } from './state.js';
import { isEmojiOnlyMessage } from './emoji-data.js';
import { icon } from './icons.js';
import { escapeHtml, openModal, closeModal, showImageLightbox, showToast } from './ui.js';

const QUICK_REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];
let openPopoverDown = false;

function shouldOpenPopoverDown(btn, container, neededHeight) {
  const anchor = btn.closest('.message-cluster') || btn;
  const anchorRect = anchor.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const spaceAbove = anchorRect.top - containerRect.top;
  const spaceBelow = containerRect.bottom - anchorRect.bottom;
  return spaceAbove < neededHeight && spaceBelow >= spaceAbove;
}

function renderAvatarHtml(name, avatarUrl, sizeClass = 'avatar-sm') {
  const initial = (name || 'A').trim().charAt(0).toUpperCase() || 'A';
  if (avatarUrl) {
    return `<div class="avatar ${sizeClass}"><img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" class="avatar-img" /></div>`;
  }
  return `<div class="avatar ${sizeClass}">${escapeHtml(initial)}</div>`;
}

function groupReactions(reactions) {
  const map = new Map();
  for (const r of reactions || []) {
    if (!r?.emoji) continue;
    const entry = map.get(r.emoji) || { emoji: r.emoji, count: 0, users: [], mine: false };
    entry.count += 1;
    if (r.userName) entry.users.push(r.userName);
    if (r.userId === state.myId) entry.mine = true;
    map.set(r.emoji, entry);
  }
  return Array.from(map.values());
}

function renderReactionsRow(msg) {
  const grouped = groupReactions(msg.reactions);
  if (grouped.length === 0) return '';
  return `
    <div class="message-reactions-row">
      ${grouped.map((g) => `
        <button
          type="button"
          class="reaction-pill ${g.mine ? 'is-mine' : ''}"
          data-msg-react-toggle="${escapeHtml(msg.id)}"
          data-react-emoji="${escapeHtml(g.emoji)}"
          title="${escapeHtml(g.users.join(', ') || 'Reaction')}"
        >
          <span>${g.emoji}</span>
          <span class="reaction-count">${g.count}</span>
        </button>
      `).join('')}
    </div>
  `;
}

function renderReadReceipt(msg, selectedChat) {
  const readers = (msg.readBy || []).filter((r) => r.userId && r.userId !== state.myId);
  const delivered = (msg.deliveredTo || []).filter((uid) => uid && uid !== state.myId);

  if (readers.length > 0) {
    const label = selectedChat?.isGroup || selectedChat?._id === 'global'
      ? `Seen by ${readers.map((r) => r.userName || 'Member').join(', ')}`
      : 'Seen';
    return `<span class="receipt-icon is-read" title="${escapeHtml(label)}">${icon('checkDouble')}</span>`;
  }
  if (delivered.length > 0) {
    return `<span class="receipt-icon" title="Delivered">${icon('checkDouble')}</span>`;
  }
  return `<span class="receipt-icon" title="Sent">${icon('check')}</span>`;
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

function openMobileMessageActionSheet(msg, mine, {
  onReply,
  onForward,
  onEdit,
  onReact,
  onPin,
  onSave,
  onTranslate,
  onDelete
}) {
  const hasText = Boolean(msg.text && msg.text.trim());
  const isSaved = (msg.savedBy || []).includes(state.myId);

  openModal({
    title: 'Message Actions',
    iconName: 'moreVertical',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:var(--bg-main);border:1px solid var(--border);border-radius:var(--radius-md);">
          ${QUICK_REACTIONS.map((emoji) => `
            <button type="button" class="quick-reaction-btn" style="width:42px;height:42px;font-size:22px;" data-sheet-react="${emoji}">${emoji}</button>
          `).join('')}
        </div>

        <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-reply>
          ${icon('reply')}
          <span>Reply</span>
        </button>

        <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-forward>
          ${icon('forward')}
          <span>Forward Message</span>
        </button>

        ${mine && hasText ? `
          <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-edit>
            ${icon('edit')}
            <span>Edit Message</span>
          </button>
        ` : ''}

        <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-pin>
          ${icon('pin')}
          <span>${msg.isPinned ? 'Unpin Message' : 'Pin Message'}</span>
        </button>

        <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-save>
          ${icon('bookmark')}
          <span>${isSaved ? 'Remove from Saved' : 'Save Message'}</span>
        </button>

        ${hasText ? `
          <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-translate>
            ${icon('languages')}
            <span>Translate with AI</span>
          </button>
          <button type="button" class="btn btn-secondary" style="justify-content:flex-start;min-height:46px;" data-sheet-copy>
            ${icon('copy')}
            <span>Copy Text</span>
          </button>
        ` : ''}

        ${mine ? `
          <button type="button" class="btn btn-danger-soft" style="justify-content:flex-start;min-height:46px;" data-sheet-delete>
            ${icon('trash')}
            <span>Delete Message</span>
          </button>
        ` : ''}
      </div>
    `,
    onMount: (card) => {
      card.querySelectorAll('[data-sheet-react]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const emoji = btn.getAttribute('data-sheet-react');
          closeModal();
          onReact(msg, emoji);
        });
      });
      card.querySelector('[data-sheet-reply]')?.addEventListener('click', () => {
        closeModal();
        onReply(msg);
      });
      card.querySelector('[data-sheet-forward]')?.addEventListener('click', () => {
        closeModal();
        onForward(msg);
      });
      card.querySelector('[data-sheet-edit]')?.addEventListener('click', () => {
        closeModal();
        onEdit(msg);
      });
      card.querySelector('[data-sheet-pin]')?.addEventListener('click', () => {
        closeModal();
        onPin(msg);
      });
      card.querySelector('[data-sheet-save]')?.addEventListener('click', () => {
        closeModal();
        onSave(msg);
      });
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
  onReplyMessage,
  onForwardMessage,
  onEditMessage,
  onReactMessage,
  onPinMessage,
  onSaveMessage,
  onTranslateMessage,
  onDeleteMessage,
  onJumpToMessage,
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
    const emojiOnly = hasText && !msg.attachment && !msg.replyTo && isEmojiOnlyMessage(msg.text);
    const isMenuOpen = state.openMessageMenuId === msg.id;
    const isReactOpen = state.openReactionPickerMsgId === msg.id;
    const isSaved = (msg.savedBy || []).includes(state.myId);
    const isHighlighted = state.highlightedMsgId === msg.id;

    return `
      <article class="message-row ${mine ? 'is-me' : 'is-other'} ${isHighlighted ? 'is-highlighted' : ''}" data-msg-id="${escapeHtml(msg.id)}">
        ${!mine ? `<span class="message-sender-label">${escapeHtml(senderDisplay)}</span>` : ''}
        <div class="message-cluster">
          ${renderAvatarHtml(senderDisplay, avatarSrc, 'avatar-sm')}
          <div class="message-bubble-wrap">
            <div class="message-bubble">
              ${msg.isForwarded ? `
                <div class="message-forwarded-tag">
                  ${icon('forward')}
                  <span>Forwarded${msg.forwardedFrom?.senderName ? ` from ${escapeHtml(msg.forwardedFrom.senderName)}` : ''}</span>
                </div>
              ` : ''}

              ${msg.replyTo?.id ? `
                <button
                  type="button"
                  class="message-reply-quote"
                  data-jump-msg="${escapeHtml(msg.replyTo.id)}"
                  title="Jump to original message"
                >
                  <span class="message-reply-author">${escapeHtml(msg.replyTo.senderName || 'Participant')}</span>
                  <span class="message-reply-snippet">${escapeHtml(
                    msg.replyTo.text || (msg.replyTo.fileName ? `📎 ${msg.replyTo.fileName}` : 'Attachment')
                  )}</span>
                </button>
              ` : ''}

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
            ${renderReactionsRow(msg)}
            ${renderTranslationBlock(msg)}
          </div>

          <div class="message-bubble-actions">
            <button
              type="button"
              class="message-action-trigger ${isReactOpen ? 'is-open' : ''}"
              data-msg-react-btn="${escapeHtml(msg.id)}"
              aria-label="Add reaction"
              title="React"
            >
              ${icon('smile')}
            </button>
            <button
              type="button"
              class="message-action-trigger ${isMenuOpen ? 'is-open' : ''}"
              data-msg-menu-btn="${escapeHtml(msg.id)}"
              aria-label="Message actions"
              title="Message actions"
            >
              ${icon('moreVertical')}
            </button>
          </div>

          ${isReactOpen ? `
            <div class="quick-reaction-bar ${openPopoverDown ? 'is-open-down' : ''}" role="toolbar" aria-label="Quick reactions">
              ${QUICK_REACTIONS.map((emoji) => `
                <button
                  type="button"
                  class="quick-reaction-btn"
                  data-quick-react="${escapeHtml(msg.id)}"
                  data-react-emoji="${emoji}"
                >${emoji}</button>
              `).join('')}
            </div>
          ` : ''}

          ${isMenuOpen ? `
            <div class="message-popover-menu ${openPopoverDown ? 'is-open-down' : ''}" role="menu">
              <button type="button" class="dropdown-item" data-msg-reply="${escapeHtml(msg.id)}">
                ${icon('reply')}
                <span>Reply</span>
              </button>
              <button type="button" class="dropdown-item" data-msg-forward="${escapeHtml(msg.id)}">
                ${icon('forward')}
                <span>Forward</span>
              </button>
              ${mine && hasText ? `
                <button type="button" class="dropdown-item" data-msg-edit="${escapeHtml(msg.id)}">
                  ${icon('edit')}
                  <span>Edit</span>
                </button>
              ` : ''}
              <button type="button" class="dropdown-item" data-msg-pin="${escapeHtml(msg.id)}">
                ${icon('pin')}
                <span>${msg.isPinned ? 'Unpin' : 'Pin'}</span>
              </button>
              <button type="button" class="dropdown-item" data-msg-save="${escapeHtml(msg.id)}">
                ${icon('bookmark')}
                <span>${isSaved ? 'Unsave' : 'Save'}</span>
              </button>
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
          ${msg.edited ? '<span class="message-meta-badge">• Edited</span>' : ''}
          ${msg.isPinned ? `<span class="message-meta-badge is-pinned">${icon('pin')} Pinned</span>` : ''}
          ${isSaved ? `<span class="message-meta-badge is-saved">${icon('bookmark')} Saved</span>` : ''}
          ${mine ? renderReadReceipt(msg, selectedChat) : ''}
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

  const messageById = new Map(messages.map((m) => [m.id, m]));

  container.querySelectorAll('[data-img-preview]').forEach((img) => {
    img.addEventListener('click', () => {
      showImageLightbox(img.getAttribute('data-img-preview'), img.getAttribute('data-img-title'));
    });
  });

  container.querySelectorAll('[data-jump-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onJumpToMessage?.(btn.getAttribute('data-jump-msg'));
    });
  });

  container.querySelectorAll('[data-msg-react-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-msg-react-btn');
      const nextId = state.openReactionPickerMsgId === id ? null : id;
      state.openMessageMenuId = null;
      state.openReactionPickerMsgId = nextId;
      openPopoverDown = nextId ? shouldOpenPopoverDown(btn, container, 64) : false;
      onRefreshState();
    });
  });

  container.querySelectorAll('[data-quick-react], [data-msg-react-toggle]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-quick-react') || btn.getAttribute('data-msg-react-toggle');
      const emoji = btn.getAttribute('data-react-emoji');
      const msg = messageById.get(id);
      state.openReactionPickerMsgId = null;
      openPopoverDown = false;
      if (msg && emoji) onReactMessage(msg, emoji);
    });
  });

  container.querySelectorAll('[data-msg-menu-btn]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-msg-menu-btn');
      const msg = messageById.get(id);
      if (!msg) return;

      state.openReactionPickerMsgId = null;
      if (window.innerWidth < 768) {
        state.openMessageMenuId = null;
        openPopoverDown = false;
        openMobileMessageActionSheet(msg, isMyMessage(msg), {
          onReply: onReplyMessage,
          onForward: onForwardMessage,
          onEdit: onEditMessage,
          onReact: onReactMessage,
          onPin: onPinMessage,
          onSave: onSaveMessage,
          onTranslate: onTranslateMessage,
          onDelete: onDeleteMessage
        });
        return;
      }

      const nextId = state.openMessageMenuId === id ? null : id;
      state.openMessageMenuId = nextId;
      openPopoverDown = nextId ? shouldOpenPopoverDown(btn, container, 290) : false;
      onRefreshState();
    });
  });

  container.querySelectorAll('[data-msg-reply]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-reply'));
      state.openMessageMenuId = null;
      if (msg) onReplyMessage(msg);
    });
  });

  container.querySelectorAll('[data-msg-forward]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-forward'));
      state.openMessageMenuId = null;
      onRefreshState();
      if (msg) onForwardMessage(msg);
    });
  });

  container.querySelectorAll('[data-msg-edit]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-edit'));
      state.openMessageMenuId = null;
      if (msg) onEditMessage(msg);
    });
  });

  container.querySelectorAll('[data-msg-pin]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-pin'));
      state.openMessageMenuId = null;
      if (msg) onPinMessage(msg);
    });
  });

  container.querySelectorAll('[data-msg-save]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const msg = messageById.get(btn.getAttribute('data-msg-save'));
      state.openMessageMenuId = null;
      if (msg) onSaveMessage(msg);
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
