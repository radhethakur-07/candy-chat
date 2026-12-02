import { conversaApi, fetchProtectedFileBlobUrl } from './api.js';
import { state, navigateHash } from './state.js';
import { icon } from './icons.js';
import { escapeHtml, openModal, closeModal, showConfirm, showImageLightbox, showToast } from './ui.js';
import { renderMarkdownHtml } from './markdown.js';
import { openBillingModal } from './billing.js';

const CAPABILITY_BADGE_LABELS = {
  general_chat: 'General AI',
  coding: 'Coding Assistant',
  image_generation: 'Image Generation',
  image_understanding: 'Vision Analysis',
  document_analysis: 'Document Assistant',
  web_research: 'Web Research',
  writing: 'Writing Assistant'
};

const STARTER_PROMPTS = [
  {
    title: 'Explain a concept',
    prompt: 'Explain JavaScript closures with a simple real-world example.'
  },
  {
    title: 'Build or debug code',
    prompt: 'Build a responsive portfolio landing page in HTML and CSS with clean typography.'
  },
  {
    title: 'Generate an image',
    prompt: 'Generate an image of a serene mountain lake at sunrise in watercolor illustration style.'
  },
  {
    title: 'Live web research',
    prompt: 'Search the latest developments in open-source AI models and summarize key highlights with sources.'
  }
];

let rootEl = null;
let onBackToChatsCallback = null;
let activeAbortController = null;
let searchDebounce = null;

function formatRelativeDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getSubscriptionSummary() {
  return state.conversa.status?.subscription || null;
}

function formatCredits(count) {
  const n = Number(count ?? 0);
  return `${n} credit${n === 1 ? '' : 's'}`;
}

function formatSidebarPreview(rawText, fallback) {
  const cleaned = String(rawText || '')
    .replace(/```[\s\S]*?```/g, '[Code snippet]')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>#\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function updateCreditsUi() {
  const sub = getSubscriptionSummary();
  const remaining = sub?.creditsRemaining ?? 0;
  const total = sub?.creditsTotal ?? 0;
  const isPro = sub?.role === 'premium' && sub?.status === 'active';

  const headerCredits = rootEl?.querySelector('#conversa-header-credits');
  if (headerCredits) {
    headerCredits.className = `badge-pill conversa-header-credits ${isPro ? 'is-sage' : 'is-blue'}`;
    headerCredits.innerHTML = `${icon('sparkles')} <span>${formatCredits(remaining)}</span>`;
  }

  const footerCredits = rootEl?.querySelector('#conversa-footer-credits');
  if (footerCredits) {
    footerCredits.innerHTML = `
      <div class="conversa-credits-top">
        <span style="font-weight:600;color:var(--deep-slate);">${isPro ? 'Conversa Pro' : 'Starter Plan'}</span>
        <span style="color:var(--text-secondary);">${remaining} / ${total} credit${Number(total) === 1 ? '' : 's'}</span>
      </div>
      <button type="button" class="btn ${isPro ? 'btn-secondary' : 'btn-primary'} btn-sm" id="conversa-manage-plan-btn" style="width:100%;min-height:38px;">
        ${icon('creditCard')} <span>${isPro ? 'Manage Plan & Usage' : 'Upgrade to Pro'}</span>
      </button>
    `;
    footerCredits.querySelector('#conversa-manage-plan-btn')?.addEventListener('click', openBillingDialog);
  }
}

function openBillingDialog() {
  openBillingModal({
    onUpdated: (newSub) => {
      if (state.conversa.status && newSub) {
        state.conversa.status.subscription = newSub;
      }
      updateCreditsUi();
    }
  });
}

function renderSidebarList() {
  const listEl = rootEl?.querySelector('#conversa-history-list');
  if (!listEl) return;

  if (state.conversa.loadingList) {
    listEl.innerHTML = `
      <div style="padding:20px;display:flex;justify-content:center;">
        <div class="loading-spinner"></div>
      </div>
    `;
    return;
  }

  const conversations = state.conversa.conversations || [];
  if (conversations.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state" style="padding:24px 12px;">
        <div class="empty-state-icon">${icon('bot')}</div>
        <div class="empty-state-title">No AI conversations yet</div>
        <p class="empty-state-desc">Start a new conversation below — ask anything, upload a PDF or image, or generate artwork.</p>
      </div>
    `;
    return;
  }

  const activeId = state.conversa.activeConversation?._id;
  listEl.innerHTML = conversations.map((conv) => {
    const isActive = conv._id === activeId;
    return `
      <div class="conversa-history-row ${isActive ? 'is-active' : ''}" data-conv-row="${escapeHtml(conv._id)}">
        <button type="button" class="conversa-history-select" data-conv-select="${escapeHtml(conv._id)}">
          <div class="conversa-history-title">${escapeHtml(conv.title || 'New Conversa AI Chat')}</div>
          <div class="conversa-history-sub">${escapeHtml(formatSidebarPreview(conv.lastMessagePreview, formatRelativeDate(conv.updatedAt) || 'New conversation'))}</div>
        </button>
        <div class="conversa-history-actions">
          <button type="button" class="icon-btn" data-conv-rename="${escapeHtml(conv._id)}" title="Rename chat" aria-label="Rename conversation">
            ${icon('edit')}
          </button>
          <button type="button" class="icon-btn is-danger" data-conv-delete="${escapeHtml(conv._id)}" title="Delete chat" aria-label="Delete conversation">
            ${icon('trash')}
          </button>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-conv-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-conv-select');
      state.conversa.drawerOpen = false;
      syncDrawerClass();
      selectConversation(id);
    });
  });

  listEl.querySelectorAll('[data-conv-rename]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-conv-rename');
      const conv = state.conversa.conversations.find((c) => c._id === id);
      if (conv) openRenameModal(conv);
    });
  });

  listEl.querySelectorAll('[data-conv-delete]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-conv-delete');
      const conv = state.conversa.conversations.find((c) => c._id === id);
      const ok = await showConfirm({
        title: 'Delete Conversation',
        message: `Delete "${conv?.title || 'this AI conversation'}" permanently along with its uploaded files?`,
        confirmLabel: 'Delete',
        danger: true
      });
      if (!ok) return;
      try {
        await conversaApi.deleteConversation(id);
        state.conversa.conversations = state.conversa.conversations.filter((c) => c._id !== id);
        if (state.conversa.activeConversation?._id === id) {
          state.conversa.activeConversation = null;
          state.conversa.messages = [];
        }
        renderSidebarList();
        renderHeaderTitle();
        renderStream();
        showToast('Conversation deleted.', 'info');
      } catch (err) {
        showToast(err.message || 'Unable to delete conversation.', 'error');
      }
    });
  });
}

function openRenameModal(conv) {
  openModal({
    title: 'Rename Conversation',
    iconName: 'edit',
    bodyHtml: `
      <form id="conversa-rename-form" class="field-group">
        <label class="field-label" for="conversa-rename-input">Conversation Title</label>
        <input
          type="text"
          id="conversa-rename-input"
          class="text-input"
          maxlength="120"
          value="${escapeHtml(conv.title || '')}"
          required
        />
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:8px;">
          <button type="button" class="btn btn-secondary" data-rename-cancel>Cancel</button>
          <button type="submit" class="btn btn-primary">Save Title</button>
        </div>
      </form>
    `,
    onMount: (card) => {
      card.querySelector('[data-rename-cancel]')?.addEventListener('click', closeModal);
      const input = card.querySelector('#conversa-rename-input');
      input?.focus();
      input?.select();
      card.querySelector('#conversa-rename-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = input?.value.trim();
        if (!title) return;
        try {
          const res = await conversaApi.renameConversation(conv._id, title);
          state.conversa.conversations = state.conversa.conversations.map((c) =>
            c._id === conv._id ? res.conversation : c
          );
          if (state.conversa.activeConversation?._id === conv._id) {
            state.conversa.activeConversation = res.conversation;
          }
          closeModal();
          renderSidebarList();
          renderHeaderTitle();
          showToast('Conversation renamed.', 'success', 2000);
        } catch (err) {
          showToast(err.message || 'Failed to rename conversation.', 'error');
        }
      });
    }
  });
}

function renderHeaderTitle() {
  const el = rootEl?.querySelector('#conversa-header-title');
  if (!el) return;
  el.textContent = state.conversa.activeConversation?.title || 'Conversa AI';
}

function syncDrawerClass() {
  const shell = rootEl?.querySelector('#conversa-shell');
  if (!shell) return;
  shell.classList.toggle('is-drawer-open', Boolean(state.conversa.drawerOpen));
}

function renderPendingAttachments() {
  const host = rootEl?.querySelector('#conversa-pending-files');
  if (!host) return;
  const list = state.conversa.pendingAttachments || [];
  if (list.length === 0) {
    host.innerHTML = '';
    return;
  }

  host.innerHTML = list.map((f) => `
    <div class="conversa-pending-chip">
      ${f.kind === 'image' ? icon('image') : icon('fileText')}
      <span title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>
      <button type="button" class="icon-btn" data-remove-pending="${escapeHtml(f.fileId)}" aria-label="Remove attachment" style="width:22px;height:22px;min-width:22px;min-height:22px;">
        ${icon('x')}
      </button>
    </div>
  `).join('');

  host.querySelectorAll('[data-remove-pending]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-remove-pending');
      state.conversa.pendingAttachments = state.conversa.pendingAttachments.filter((item) => item.fileId !== id);
      renderPendingAttachments();
      syncComposerControls();
    });
  });
}

function syncComposerControls() {
  const textarea = rootEl?.querySelector('#conversa-prompt-input');
  const sendBtn = rootEl?.querySelector('#conversa-send-btn');
  const stopBtn = rootEl?.querySelector('#conversa-stop-btn');
  const generating = Boolean(state.conversa.generating);

  if (stopBtn) stopBtn.style.display = generating ? 'inline-flex' : 'none';
  if (sendBtn) {
    sendBtn.style.display = generating ? 'none' : 'inline-flex';
    const hasPrompt = Boolean(textarea?.value.trim());
    const hasFiles = (state.conversa.pendingAttachments || []).length > 0;
    sendBtn.disabled = !hasPrompt && !hasFiles;
  }
}

async function hydrateProtectedMedia(container) {
  if (!container) return;
  const imgNodes = container.querySelectorAll('img[data-protected-file-id]');
  await Promise.all(Array.from(imgNodes).map(async (img) => {
    const fileId = img.getAttribute('data-protected-file-id');
    if (!fileId || img.getAttribute('data-hydrated') === '1') return;
    img.setAttribute('data-hydrated', '1');
    try {
      const blobUrl = await fetchProtectedFileBlobUrl(fileId, false);
      if (blobUrl) {
        img.src = blobUrl;
      }
    } catch {
      img.alt = 'Unable to load image';
    }
  }));
}

function renderMessageTurnHtml(msg) {
  if (msg.role === 'user') {
    const attachments = msg.attachments || [];
    return `
      <div class="conversa-turn is-user" data-ai-msg-id="${escapeHtml(msg._id)}">
        ${attachments.length > 0 ? `
          <div class="conversa-user-attachments">
            ${attachments.map((att) => att.kind === 'image'
              ? `<img class="conversa-attach-thumb" data-protected-file-id="${escapeHtml(att.fileId)}" data-preview-title="${escapeHtml(att.name)}" alt="${escapeHtml(att.name)}" />`
              : `<div class="conversa-attach-chip">${icon('fileText')}<span>${escapeHtml(att.name)}</span></div>`
            ).join('')}
          </div>
        ` : ''}
        ${msg.text ? `<div class="conversa-user-bubble">${escapeHtml(msg.text)}</div>` : ''}
      </div>
    `;
  }

  const capLabel = CAPABILITY_BADGE_LABELS[msg.intent] || 'General AI';
  const generatedImages = msg.generatedImages || [];
  const citations = msg.citations || [];

  return `
    <article class="conversa-turn is-assistant" data-ai-msg-id="${escapeHtml(msg._id)}">
      <div class="conversa-assistant-card">
        <div class="conversa-assistant-meta">
          <div class="conversa-assistant-badge-row">
            <span class="badge-pill is-blue">${icon('sparkles')} ${escapeHtml(capLabel)}</span>
            ${msg.intent === 'web_research' ? `
              <span class="badge-pill ${msg.grounded ? 'is-sage' : ''}">
                ${icon('globe')} ${msg.grounded ? 'Grounded Sources' : 'Search Unavailable'}
              </span>
            ` : ''}
          </div>
          ${msg.usage?.creditsCharged ? `
            <span style="font-size:11px;color:var(--text-secondary);">${formatCredits(msg.usage.creditsCharged)}</span>
          ` : ''}
        </div>

        ${generatedImages.length > 0 ? `
          <div class="conversa-generated-grid">
            ${generatedImages.map((img, idx) => `
              <div class="conversa-image-card">
                <img
                  class="conversa-generated-img"
                  data-protected-file-id="${escapeHtml(img.fileId)}"
                  data-preview-title="Generated Image (${escapeHtml(img.aspectRatio || '1:1')})"
                  alt="${escapeHtml(img.prompt || 'Generated image')}"
                />
                <div class="conversa-image-card-bar">
                  <span style="font-size:12px;color:var(--text-secondary);">${escapeHtml(img.aspectRatio || '1:1')}</span>
                  <div style="display:flex;gap:6px;">
                    <button
                      type="button"
                      class="code-action-btn"
                      data-download-file="${escapeHtml(img.fileId)}"
                      data-download-name="conversa-image-${idx + 1}.png"
                    >
                      ${icon('download')} <span>Download</span>
                    </button>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        ` : ''}

        ${msg.text ? `
          <div class="conversa-markdown">${renderMarkdownHtml(msg.text, msg._id)}</div>
        ` : ''}

        ${citations.length > 0 ? `
          <div class="conversa-citations">
            <div class="conversa-citations-label">Sources (${citations.length})</div>
            <div class="conversa-citation-list">
              ${citations.map((c) => `
                <a
                  href="${escapeHtml(c.url)}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="conversa-citation-chip"
                  title="${escapeHtml(c.title)} — ${escapeHtml(c.url)}"
                >
                  ${icon('externalLink')}
                  <span>${escapeHtml(c.title || c.domain || c.url)}</span>
                </a>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="conversa-msg-actions">
          <button type="button" class="conversa-msg-action-btn" data-copy-msg="${escapeHtml(msg._id)}">
            ${icon('copy')} <span>Copy</span>
          </button>
          <button type="button" class="conversa-msg-action-btn" data-regen-msg="${escapeHtml(msg._id)}">
            ${icon('refresh')} <span>Regenerate</span>
          </button>
          <button type="button" class="conversa-msg-action-btn ${msg.feedback === 'up' ? 'is-active' : ''}" data-feedback-msg="${escapeHtml(msg._id)}" data-feedback-val="up" aria-label="Helpful response">
            ${icon('thumbsUp')}
          </button>
          <button type="button" class="conversa-msg-action-btn ${msg.feedback === 'down' ? 'is-active' : ''}" data-feedback-msg="${escapeHtml(msg._id)}" data-feedback-val="down" aria-label="Not helpful">
            ${icon('thumbsDown')}
          </button>
        </div>
      </div>
    </article>
  `;
}

function bindStreamEvents(container) {
  container.querySelectorAll('[data-starter-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prompt = btn.getAttribute('data-starter-prompt');
      const textarea = rootEl?.querySelector('#conversa-prompt-input');
      if (textarea && prompt) {
        textarea.value = prompt;
        autoResizePrompt(textarea);
        syncComposerControls();
        sendPrompt();
      }
    });
  });

  container.querySelectorAll('img[data-protected-file-id]').forEach((img) => {
    img.addEventListener('click', () => {
      if (img.src) {
        showImageLightbox(img.src, img.getAttribute('data-preview-title') || 'Image');
      }
    });
  });

  container.querySelectorAll('[data-download-file]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const fileId = btn.getAttribute('data-download-file');
      const name = btn.getAttribute('data-download-name') || 'conversa-download.png';
      try {
        const blobUrl = await fetchProtectedFileBlobUrl(fileId, true);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
      } catch (err) {
        showToast(err.message || 'Unable to download file.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-copy-code]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const blockId = btn.getAttribute('data-copy-code');
      const raw = container.querySelector(`[data-raw-code="${blockId}"]`)?.value || '';
      try {
        await navigator.clipboard.writeText(raw);
        showToast('Code copied to clipboard.', 'success', 1800);
      } catch {
        showToast('Unable to copy code.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-download-code]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const blockId = btn.getAttribute('data-download-code');
      const filename = btn.getAttribute('data-code-filename') || 'snippet.txt';
      const raw = container.querySelector(`[data-raw-code="${blockId}"]`)?.value || '';
      const blob = new Blob([raw], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    });
  });

  const msgMap = new Map((state.conversa.messages || []).map((m) => [m._id, m]));

  container.querySelectorAll('[data-copy-msg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msg = msgMap.get(btn.getAttribute('data-copy-msg'));
      if (!msg?.text) return;
      try {
        await navigator.clipboard.writeText(msg.text);
        showToast('Response copied.', 'success', 1800);
      } catch {
        showToast('Unable to copy text.', 'error');
      }
    });
  });

  container.querySelectorAll('[data-regen-msg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      handleRegenerate(btn.getAttribute('data-regen-msg'));
    });
  });

  container.querySelectorAll('[data-feedback-msg]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msgId = btn.getAttribute('data-feedback-msg');
      const val = btn.getAttribute('data-feedback-val');
      const msg = msgMap.get(msgId);
      if (!msg) return;
      const nextFeedback = msg.feedback === val ? null : val;
      try {
        const res = await conversaApi.submitFeedback(msgId, nextFeedback);
        state.conversa.messages = state.conversa.messages.map((m) =>
          m._id === msgId ? res.message : m
        );
        renderStream({ scrollToBottom: false });
      } catch (err) {
        showToast(err.message || 'Could not save feedback.', 'error');
      }
    });
  });
}

function renderStream({ scrollToBottom = true } = {}) {
  const scrollHost = rootEl?.querySelector('#conversa-messages-scroll');
  if (!scrollHost) return;

  if (state.conversa.loadingMessages) {
    scrollHost.innerHTML = `
      <div style="margin:auto;display:flex;flex-direction:column;align-items:center;gap:12px;">
        <div class="loading-spinner"></div>
        <span style="font-size:13px;color:var(--text-secondary);">Loading conversation...</span>
      </div>
    `;
    return;
  }

  const messages = state.conversa.messages || [];
  if (messages.length === 0 && !state.conversa.generating) {
    scrollHost.innerHTML = `
      <div class="conversa-welcome">
        <div class="conversa-welcome-icon">${icon('sparkles')}</div>
        <div>
          <h2 style="font-size:24px;font-weight:600;">Conversa AI</h2>
          <p style="font-size:14px;color:var(--text-secondary);margin-top:6px;line-height:1.6;">
            Ask questions, generate or debug code, analyze uploaded PDFs &amp; images, create illustrations, or research live topics — all inside one intelligent conversation.
          </p>
        </div>
        <div class="conversa-starter-grid">
          ${STARTER_PROMPTS.map((item) => `
            <button type="button" class="conversa-starter-btn" data-starter-prompt="${escapeHtml(item.prompt)}">
              <span class="conversa-starter-title">${escapeHtml(item.title)}</span>
              <span class="conversa-starter-prompt">${escapeHtml(item.prompt)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
    bindStreamEvents(scrollHost);
    return;
  }

  const streamingHtml = state.conversa.generating ? `
    <article class="conversa-turn is-assistant" id="conversa-streaming-card">
      <div class="conversa-assistant-card">
        <div class="conversa-assistant-meta">
          <span class="badge-pill is-blue">${icon('sparkles')} ${escapeHtml(state.conversa.streamingIntentLabel || 'Thinking...')}</span>
          <span style="font-size:11.5px;color:var(--text-secondary);">Streaming response...</span>
        </div>
        <div class="conversa-markdown" id="conversa-streaming-body">
          ${state.conversa.streamingText
            ? renderMarkdownHtml(state.conversa.streamingText, 'streaming')
            : `<div class="typing-bubble" style="background:var(--bg-main);"><span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span></div>`}
        </div>
      </div>
    </article>
  ` : '';

  scrollHost.innerHTML = `
    <div class="conversa-stream-inner">
      ${messages.map(renderMessageTurnHtml).join('')}
      ${streamingHtml}
    </div>
  `;

  bindStreamEvents(scrollHost);
  hydrateProtectedMedia(scrollHost);
  if (scrollToBottom) {
    scrollHost.scrollTop = scrollHost.scrollHeight;
  }
}

async function selectConversation(conversationId) {
  if (!conversationId) return;
  state.conversa.loadingMessages = true;
  renderSidebarList();
  renderStream();
  try {
    const res = await conversaApi.getConversation(conversationId);
    state.conversa.activeConversation = res.conversation;
    state.conversa.messages = res.messages || [];
    state.conversa.loadingMessages = false;
    renderHeaderTitle();
    renderSidebarList();
    renderStream();
  } catch (err) {
    state.conversa.loadingMessages = false;
    showToast(err.message || 'Unable to load conversation.', 'error');
    renderStream();
  }
}

function startNewChat() {
  if (state.conversa.generating) return;
  state.conversa.activeConversation = null;
  state.conversa.messages = [];
  state.conversa.pendingAttachments = [];
  state.conversa.drawerOpen = false;
  syncDrawerClass();
  renderHeaderTitle();
  renderSidebarList();
  renderPendingAttachments();
  renderStream();
  syncComposerControls();
  rootEl?.querySelector('#conversa-prompt-input')?.focus();
}

function autoResizePrompt(textarea) {
  if (!textarea) return;
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`;
}

async function handleUploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const maxBytes = state.conversa.status?.limits?.maxFileBytes || (8 * 1024 * 1024);
  const maxFiles = state.conversa.status?.limits?.maxFilesPerMessage || 3;

  for (const file of files) {
    if ((state.conversa.pendingAttachments || []).length >= maxFiles) {
      showToast(`You can attach up to ${maxFiles} files per message.`, 'info');
      break;
    }
    if (file.size > maxBytes) {
      const mb = (maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
      showToast(`"${file.name}" exceeds the ${mb} MB size limit.`, 'error');
      continue;
    }
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
        reader.readAsDataURL(file);
      });

      const res = await conversaApi.uploadFile({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        dataUrl,
        conversationId: state.conversa.activeConversation?._id || null
      });
      if (res?.file) {
        state.conversa.pendingAttachments = [...state.conversa.pendingAttachments, res.file];
        renderPendingAttachments();
        syncComposerControls();
        showToast(`Attached ${file.name}`, 'success', 1800);
      }
    } catch (err) {
      showToast(err.message || `Failed to upload ${file.name}.`, 'error');
    }
  }
}

async function sendPrompt() {
  if (state.conversa.generating) return;
  const textarea = rootEl?.querySelector('#conversa-prompt-input');
  const prompt = (textarea?.value || '').trim();
  const attachments = [...(state.conversa.pendingAttachments || [])];
  if (!prompt && attachments.length === 0) return;

  const optimisticUserMsg = {
    _id: `temp_u_${Date.now()}`,
    role: 'user',
    text: prompt,
    attachments
  };

  state.conversa.messages = [...state.conversa.messages, optimisticUserMsg];
  state.conversa.pendingAttachments = [];
  state.conversa.generating = true;
  state.conversa.streamingText = '';
  state.conversa.streamingIntentLabel = 'Routing...';

  if (textarea) {
    textarea.value = '';
    autoResizePrompt(textarea);
  }
  renderPendingAttachments();
  syncComposerControls();
  renderStream();

  activeAbortController = new AbortController();

  try {
    const res = await conversaApi.streamMessage({
      conversationId: state.conversa.activeConversation?._id || null,
      prompt,
      attachmentIds: attachments.map((a) => a.fileId),
      signal: activeAbortController.signal,
      onMeta: (meta) => {
        state.conversa.streamingIntentLabel = meta.capabilityLabel || 'Conversa AI';
        if (meta.userMessage) {
          state.conversa.messages = state.conversa.messages.map((m) =>
            m._id === optimisticUserMsg._id ? meta.userMessage : m
          );
        }
        renderStream();
      },
      onDelta: (deltaText) => {
        state.conversa.streamingText += deltaText;
        const bodyEl = rootEl?.querySelector('#conversa-streaming-body');
        if (bodyEl) {
          bodyEl.innerHTML = renderMarkdownHtml(state.conversa.streamingText, 'streaming');
          const scrollHost = rootEl?.querySelector('#conversa-messages-scroll');
          if (scrollHost) scrollHost.scrollTop = scrollHost.scrollHeight;
        }
      }
    });

    state.conversa.generating = false;
    state.conversa.streamingText = '';
    activeAbortController = null;

    if (res?.conversation) {
      state.conversa.activeConversation = res.conversation;
      const exists = state.conversa.conversations.some((c) => c._id === res.conversation._id);
      state.conversa.conversations = exists
        ? [res.conversation, ...state.conversa.conversations.filter((c) => c._id !== res.conversation._id)]
        : [res.conversation, ...state.conversa.conversations];
    }

    if (res?.assistantMessage) {
      state.conversa.messages = [
        ...state.conversa.messages.filter((m) => m._id !== optimisticUserMsg._id && m._id !== res.userMessage?._id),
        ...(res.userMessage ? [res.userMessage] : []),
        res.assistantMessage
      ];
    }

    if (res?.subscription && state.conversa.status) {
      state.conversa.status.subscription = res.subscription;
    }

    renderHeaderTitle();
    renderSidebarList();
    updateCreditsUi();
    renderStream();
    syncComposerControls();
  } catch (err) {
    state.conversa.generating = false;
    state.conversa.streamingText = '';
    activeAbortController = null;
    state.conversa.messages = state.conversa.messages.filter((m) => m._id !== optimisticUserMsg._id);
    renderStream();
    syncComposerControls();

    if (err?.name === 'AbortError') {
      showToast('Generation stopped.', 'info', 2000);
      return;
    }

    showToast(err.message || 'Unable to reach Conversa AI.', 'error', 5000);
    if (err.status === 402 || err.status === 403) {
      openBillingDialog();
    }
  }
}

async function handleRegenerate(messageId) {
  const convId = state.conversa.activeConversation?._id;
  if (!convId || !messageId || state.conversa.generating) return;

  state.conversa.generating = true;
  state.conversa.streamingIntentLabel = 'Regenerating...';
  state.conversa.streamingText = '';
  syncComposerControls();
  renderStream();

  try {
    const res = await conversaApi.regenerate(convId, messageId);
    state.conversa.generating = false;
    if (res.conversation) {
      state.conversa.activeConversation = res.conversation;
      state.conversa.conversations = state.conversa.conversations.map((c) =>
        c._id === res.conversation._id ? res.conversation : c
      );
    }
    if (res.assistantMessage) {
      state.conversa.messages = [...state.conversa.messages, res.assistantMessage];
    }
    if (res.subscription && state.conversa.status) {
      state.conversa.status.subscription = res.subscription;
    }
    updateCreditsUi();
    renderSidebarList();
    renderStream();
    syncComposerControls();
  } catch (err) {
    state.conversa.generating = false;
    renderStream();
    syncComposerControls();
    showToast(err.message || 'Failed to regenerate response.', 'error');
    if (err.status === 402 || err.status === 403) openBillingDialog();
  }
}

async function loadInitialConversaData() {
  state.conversa.loadingList = true;
  renderSidebarList();
  try {
    const [statusRes, listRes] = await Promise.all([
      conversaApi.getStatus(),
      conversaApi.listConversations(state.conversa.searchQuery)
    ]);
    state.conversa.status = statusRes;
    state.conversa.conversations = listRes.conversations || [];
    state.conversa.loadingList = false;
    updateCreditsUi();
    renderSidebarList();
  } catch (err) {
    state.conversa.loadingList = false;
    renderSidebarList();
    showToast(err.message || 'Unable to load Conversa AI workspace.', 'error');
  }
}

export async function mountConversaWorkspace(root, { onBackToChats }) {
  rootEl = root;
  onBackToChatsCallback = onBackToChats;

  rootEl.innerHTML = `
    <div class="conversa-shell ${state.conversa.drawerOpen ? 'is-drawer-open' : ''}" id="conversa-shell">
      <div class="conversa-drawer-backdrop" id="conversa-drawer-backdrop"></div>

      <aside class="conversa-sidebar" aria-label="Conversa AI history">
        <header class="conversa-sidebar-header">
          <div class="conversa-brand">
            <span class="conversa-brand-badge">${icon('sparkles')}</span>
            <h1 class="conversa-brand-name">Conversa AI</h1>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="conversa-back-chats-btn" title="Return to Candy Chat">
            ${icon('arrowLeft')} <span>Chats</span>
          </button>
        </header>

        <div class="conversa-sidebar-controls">
          <button type="button" class="btn btn-primary conversa-new-btn" id="conversa-new-chat-btn">
            ${icon('plus')} <span>New Chat</span>
          </button>
          <div class="input-wrap">
            <span class="input-icon">${icon('search')}</span>
            <input
              type="search"
              id="conversa-search-input"
              class="text-input has-left-icon sidebar-search-input"
              placeholder="Search AI conversations..."
              value="${escapeHtml(state.conversa.searchQuery)}"
            />
          </div>
        </div>

        <div class="conversa-history-list" id="conversa-history-list"></div>

        <footer class="conversa-sidebar-footer">
          <div class="conversa-credits-box" id="conversa-footer-credits"></div>
        </footer>
      </aside>

      <main class="conversa-stage">
        <header class="conversa-header">
          <div class="conversa-header-left">
            <button type="button" class="icon-btn conversa-mobile-only" id="conversa-open-drawer-btn" aria-label="Open history drawer">
              ${icon('menu')}
            </button>
            <button type="button" class="icon-btn conversa-mobile-only" id="conversa-mobile-back-btn" aria-label="Back to Candy Chat">
              ${icon('arrowLeft')}
            </button>
            <h2 class="conversa-header-title" id="conversa-header-title">Conversa AI</h2>
          </div>
          <div class="conversa-header-actions">
            <button type="button" class="badge-pill is-blue conversa-header-credits" id="conversa-header-credits" title="View credits &amp; subscription">
              ${icon('sparkles')} <span>-- credits</span>
            </button>
            <button type="button" class="icon-btn conversa-mobile-only" id="conversa-mobile-new-btn" aria-label="New AI chat">
              ${icon('plus')}
            </button>
          </div>
        </header>

        <div class="conversa-messages-scroll" id="conversa-messages-scroll" role="log" aria-live="polite"></div>

        <div class="conversa-composer-wrap">
          <div class="conversa-composer-inner">
            <div class="conversa-pending-files" id="conversa-pending-files"></div>
            <form class="conversa-composer-box" id="conversa-composer-form">
              <button type="button" class="icon-btn" id="conversa-attach-img-btn" title="Upload image" aria-label="Upload image">
                ${icon('image')}
              </button>
              <button type="button" class="icon-btn" id="conversa-attach-doc-btn" title="Upload PDF or document" aria-label="Upload PDF or document">
                ${icon('paperclip')}
              </button>
              <input type="file" id="conversa-image-input" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only" multiple />
              <input type="file" id="conversa-doc-input" accept=".pdf,.txt,.md,.csv,.json,.js,.ts,.py,.html,.css,.java,.c,.cpp" class="sr-only" multiple />
              <textarea
                id="conversa-prompt-input"
                class="conversa-composer-input"
                rows="1"
                placeholder="Ask Conversa AI anything, drop code, upload a PDF/image, or request an image..."
              ></textarea>
              <button type="button" class="conversa-stop-btn" id="conversa-stop-btn" style="display:none;" title="Stop generation" aria-label="Stop generation">
                ${icon('square')}
              </button>
              <button type="submit" class="composer-send-btn" id="conversa-send-btn" aria-label="Send prompt" disabled>
                ${icon('send')}
              </button>
            </form>
            <div class="conversa-composer-hint">
              <span>Enter to send · Shift+Enter for newline · Auto-routes Chat, Code, Vision, PDF, Web &amp; Images</span>
              <span>Powered by Gemini</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  `;

  updateCreditsUi();
  renderHeaderTitle();
  renderPendingAttachments();
  renderStream();
  syncComposerControls();

  rootEl.querySelector('#conversa-back-chats-btn')?.addEventListener('click', () => {
    navigateHash('#/chat');
    onBackToChatsCallback?.();
  });
  rootEl.querySelector('#conversa-mobile-back-btn')?.addEventListener('click', () => {
    navigateHash('#/chat');
    onBackToChatsCallback?.();
  });
  rootEl.querySelector('#conversa-open-drawer-btn')?.addEventListener('click', () => {
    state.conversa.drawerOpen = true;
    syncDrawerClass();
  });
  rootEl.querySelector('#conversa-drawer-backdrop')?.addEventListener('click', () => {
    state.conversa.drawerOpen = false;
    syncDrawerClass();
  });
  rootEl.querySelector('#conversa-new-chat-btn')?.addEventListener('click', startNewChat);
  rootEl.querySelector('#conversa-mobile-new-btn')?.addEventListener('click', startNewChat);
  rootEl.querySelector('#conversa-header-credits')?.addEventListener('click', openBillingDialog);

  let searchReqSeq = 0;
  const runSidebarSearch = async (queryVal) => {
    const seq = ++searchReqSeq;
    try {
      const res = await conversaApi.listConversations(queryVal);
      if (seq !== searchReqSeq || !rootEl) return;
      state.conversa.conversations = res.conversations || [];
      renderSidebarList();
    } catch {
      // Ignore transient search error
    }
  };

  const searchEl = rootEl.querySelector('#conversa-search-input');
  searchEl?.addEventListener('input', (e) => {
    const q = e.target.value;
    state.conversa.searchQuery = q;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => runSidebarSearch(q), q.trim() === '' ? 40 : 180);
  });
  searchEl?.addEventListener('search', (e) => {
    const q = e.target.value;
    state.conversa.searchQuery = q;
    clearTimeout(searchDebounce);
    runSidebarSearch(q);
  });

  const imgInput = rootEl.querySelector('#conversa-image-input');
  const docInput = rootEl.querySelector('#conversa-doc-input');
  rootEl.querySelector('#conversa-attach-img-btn')?.addEventListener('click', () => imgInput?.click());
  rootEl.querySelector('#conversa-attach-doc-btn')?.addEventListener('click', () => docInput?.click());

  imgInput?.addEventListener('change', (e) => {
    handleUploadFiles(e.target.files);
    imgInput.value = '';
  });
  docInput?.addEventListener('change', (e) => {
    handleUploadFiles(e.target.files);
    docInput.value = '';
  });

  const textarea = rootEl.querySelector('#conversa-prompt-input');
  textarea?.addEventListener('input', () => {
    autoResizePrompt(textarea);
    syncComposerControls();
  });
  textarea?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendPrompt();
    }
  });

  rootEl.querySelector('#conversa-composer-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendPrompt();
  });

  rootEl.querySelector('#conversa-stop-btn')?.addEventListener('click', () => {
    activeAbortController?.abort();
  });

  await loadInitialConversaData();
}

export function unmountConversaWorkspace() {
  if (activeAbortController) {
    activeAbortController.abort();
    activeAbortController = null;
  }
  clearTimeout(searchDebounce);
  state.conversa.generating = false;
  rootEl = null;
}
