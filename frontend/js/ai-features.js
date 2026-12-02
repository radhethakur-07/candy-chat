import { AI_LANGUAGES } from './config.js';
import { aiApi } from './api.js';
import { state, getAllContacts, getRoomIdForContact, navigateHash } from './state.js';
import { icon } from './icons.js';
import { escapeHtml, openModal, closeModal, showToast } from './ui.js';

export function openTranslateModal(message, chatId, onUpdate) {
  if (!message?.text?.trim()) {
    showToast('This message has no text to translate.', 'info');
    return;
  }

  const snippet = message.text.trim().length > 140
    ? `${message.text.trim().slice(0, 140)}...`
    : message.text.trim();

  openModal({
    title: 'Translate Message',
    iconName: 'languages',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div style="padding:10px 12px;background:var(--bg-main);border:1px solid var(--border);border-radius:var(--radius-sm);font-size:13px;color:var(--text-secondary);">
          <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4px;">Original Message</div>
          <div style="color:var(--text-main);word-break:break-word;">${escapeHtml(snippet)}</div>
        </div>

        <div>
          <div class="field-label" style="margin-bottom:8px;">Select Target Language</div>
          <div class="lang-grid">
            ${AI_LANGUAGES.map((lang) => `
              <button type="button" class="lang-option-btn" data-lang-choice="${escapeHtml(lang.name)}">
                <span>${escapeHtml(lang.name)}</span>
                <span style="font-size:12px;color:var(--text-secondary);">${escapeHtml(lang.native)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <form id="custom-lang-form" class="add-friend-form" style="padding-top:4px;">
          <input
            type="text"
            id="custom-lang-input"
            class="text-input add-friend-input"
            maxlength="40"
            placeholder="Or type another language (e.g. Italian, Korean)..."
          />
          <button type="submit" class="btn btn-secondary add-friend-btn">Translate</button>
        </form>
      </div>
    `,
    onMount: (card) => {
      const runTranslation = async (targetLanguage) => {
        const cleanLang = (targetLanguage || '').trim();
        if (!cleanLang) return;
        closeModal();

        state.translationsByMsgId[message.id] = {
          loading: true,
          targetLanguage: cleanLang,
          translatedText: '',
          detectedSourceLanguage: '',
          showOriginal: false,
          error: null
        };
        onUpdate();

        try {
          const res = await aiApi.translate({
            chatId,
            messageId: message.id,
            text: message.text,
            targetLanguage: cleanLang
          });
          state.translationsByMsgId[message.id] = {
            loading: false,
            targetLanguage: res.targetLanguage || cleanLang,
            translatedText: res.translatedText,
            detectedSourceLanguage: res.detectedSourceLanguage || 'Auto',
            showOriginal: false,
            error: null
          };
          onUpdate();
        } catch (err) {
          state.translationsByMsgId[message.id] = {
            loading: false,
            targetLanguage: cleanLang,
            translatedText: '',
            detectedSourceLanguage: '',
            showOriginal: false,
            error: err.message || 'Translation failed.'
          };
          showToast(err.message || 'Translation failed.', 'error');
          onUpdate();
        }
      };

      card.querySelectorAll('[data-lang-choice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          runTranslation(btn.getAttribute('data-lang-choice'));
        });
      });

      card.querySelector('#custom-lang-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = card.querySelector('#custom-lang-input')?.value || '';
        if (!val.trim()) {
          showToast('Please enter a language name.', 'info');
          return;
        }
        runTranslation(val);
      });
    }
  });
}

function renderListSection(title, items, emptyText) {
  if (!Array.isArray(items) || items.length === 0) {
    return `
      <div class="summary-section">
        <h4 class="summary-section-title">${escapeHtml(title)}</h4>
        <p class="summary-empty-item">${escapeHtml(emptyText)}</p>
      </div>
    `;
  }
  return `
    <div class="summary-section">
      <h4 class="summary-section-title">${escapeHtml(title)}</h4>
      <ul class="summary-list">
        ${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>
    </div>
  `;
}

export async function openSummaryModal(chatId, chatName) {
  if (!chatId) return;

  const card = openModal({
    title: `AI Summary — ${chatName || 'Conversation'}`,
    iconName: 'sparkles',
    size: 'lg',
    bodyHtml: `
      <div style="display:flex;flex-direction:column;gap:14px;padding:6px 0;" id="ai-summary-body">
        <div style="display:flex;align-items:center;gap:10px;color:var(--text-secondary);">
          <div class="spinner spinner-sm"></div>
          <span>Analyzing conversation messages with Gemini AI...</span>
        </div>
        <div class="skeleton" style="height:68px;"></div>
        <div class="skeleton" style="height:24px;width:72%;"></div>
        <div class="skeleton" style="height:24px;width:85%;"></div>
        <div class="skeleton" style="height:24px;width:60%;"></div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-summary-refresh>Regenerate</button>
      <button type="button" class="btn btn-primary" data-summary-close>Done</button>
    `
  });

  if (!card) return;
  const bodyEl = card.querySelector('#ai-summary-body');
  const refreshBtn = card.querySelector('[data-summary-refresh]');
  const closeBtn = card.querySelector('[data-summary-close]');

  closeBtn?.addEventListener('click', closeModal);

  const loadSummary = async () => {
    if (refreshBtn) refreshBtn.disabled = true;
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;color:var(--text-secondary);">
          <div class="spinner spinner-sm"></div>
          <span>Generating concise conversation summary...</span>
        </div>
        <div class="skeleton" style="height:68px;"></div>
        <div class="skeleton" style="height:24px;width:72%;"></div>
        <div class="skeleton" style="height:24px;width:85%;"></div>
      `;
    }

    try {
      const res = await aiApi.summarize({ chatId, limit: 120 });
      if (!bodyEl) return;

      const metaNote = res?.meta?.note || '';
      const isPartial = Boolean(res?.meta?.isPartial);

      bodyEl.innerHTML = `
        ${metaNote ? `
          <div style="margin-bottom:14px;">
            <span class="badge-pill ${isPartial ? 'is-blue' : 'is-sage'}">
              ${icon(isPartial ? 'info' : 'checkCircle')}
              <span>${escapeHtml(metaNote)}</span>
            </span>
          </div>
        ` : ''}

        <div class="summary-section">
          <h4 class="summary-section-title">Conversation Overview</h4>
          <p class="summary-overview-text">${escapeHtml(res.overview || '')}</p>
        </div>

        ${renderListSection('Important Discussion Points', res.keyPoints, 'No key discussion points extracted.')}
        ${renderListSection('Important Decisions', res.decisions, 'No formal decisions were made.')}
        ${renderListSection('Pending Questions', res.pendingQuestions, 'No open or unanswered questions.')}
        ${renderListSection('Tasks & Action Items', res.actionItems, 'No specific action items identified.')}
      `;
    } catch (err) {
      if (!bodyEl) return;
      bodyEl.innerHTML = `
        <div class="empty-state" style="padding:20px 10px;">
          <div class="empty-state-icon">${icon('alertCircle')}</div>
          <div class="empty-state-title">Could not generate summary</div>
          <p class="empty-state-desc">${escapeHtml(err.message || 'Unable to summarize this conversation.')}</p>
        </div>
      `;
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  };

  refreshBtn?.addEventListener('click', loadSummary);
  await loadSummary();
}

export async function triggerSmartReplies(chatId, onUpdate) {
  if (!chatId) return;

  state.smartRepliesOpen = true;
  state.smartRepliesByRoom[chatId] = {
    loading: true,
    error: null,
    noReplyNeeded: false,
    contextNote: '',
    suggestions: []
  };
  onUpdate();

  try {
    const res = await aiApi.smartReply({ chatId });
    state.smartRepliesByRoom[chatId] = {
      loading: false,
      error: null,
      noReplyNeeded: Boolean(res.noReplyNeeded),
      contextNote: res.contextNote || '',
      suggestions: Array.isArray(res.suggestions) ? res.suggestions : []
    };
  } catch (err) {
    state.smartRepliesByRoom[chatId] = {
      loading: false,
      error: err.message || 'Unable to generate smart replies.',
      noReplyNeeded: false,
      contextNote: '',
      suggestions: []
    };
  }
  onUpdate();
}

export function renderSmartReplyBarMarkup(chatId) {
  if (!state.smartRepliesOpen || !chatId) return '';
  const data = state.smartRepliesByRoom[chatId];
  if (!data) return '';

  if (data.loading) {
    return `
      <div class="smart-reply-panel">
        <div class="smart-reply-header">
          <div class="smart-reply-title">${icon('sparkles')} <span>Generating Smart Replies...</span></div>
          <button type="button" class="icon-btn" style="width:28px;height:28px;min-width:28px;min-height:28px;" data-smart-close aria-label="Close smart replies">${icon('x')}</button>
        </div>
        <div class="smart-reply-cards">
          <div class="skeleton" style="height:58px;"></div>
          <div class="skeleton" style="height:58px;"></div>
          <div class="skeleton" style="height:58px;"></div>
        </div>
      </div>
    `;
  }

  if (data.error) {
    return `
      <div class="smart-reply-panel">
        <div class="smart-reply-header">
          <div class="smart-reply-title">${icon('alertCircle')} <span>Smart Reply Unavailable</span></div>
          <button type="button" class="icon-btn" style="width:28px;height:28px;min-width:28px;min-height:28px;" data-smart-close aria-label="Close smart replies">${icon('x')}</button>
        </div>
        <p class="smart-reply-note">${escapeHtml(data.error)}</p>
      </div>
    `;
  }

  return `
    <div class="smart-reply-panel" aria-label="AI Smart Reply Suggestions">
      <div class="smart-reply-header">
        <div class="smart-reply-title">
          ${icon('sparkles')}
          <span>Smart Replies</span>
          ${data.noReplyNeeded ? '<span class="badge-pill is-sage">Optional reply</span>' : ''}
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="icon-btn" style="width:28px;height:28px;min-width:28px;min-height:28px;" data-smart-refresh title="Refresh suggestions" aria-label="Refresh smart replies">${icon('refresh')}</button>
          <button type="button" class="icon-btn" style="width:28px;height:28px;min-width:28px;min-height:28px;" data-smart-close aria-label="Close smart replies">${icon('x')}</button>
        </div>
      </div>
      ${data.contextNote ? `<p class="smart-reply-note">${escapeHtml(data.contextNote)}</p>` : ''}
      <div class="smart-reply-cards">
        ${data.suggestions.map((s, idx) => `
          <button type="button" class="smart-reply-chip" data-smart-pick="${idx}">
            <span class="smart-reply-tone ${String(s.tone).toLowerCase() === 'friendly' ? 'is-friendly' : ''}">${escapeHtml(s.tone)}</span>
            <span class="smart-reply-text">${escapeHtml(s.text)}</span>
          </button>
        `).join('')}
      </div>
    </div>
  `;
}

export function renderMobileAiAssistantView(container, { onOpenConversationSummary }) {
  const contacts = getAllContacts();
  const statusConfigured = state.aiStatus?.configured;
  const modelName = state.aiStatus?.model || 'Gemini AI';

  container.innerHTML = `
    <header class="mobile-panel-header">
      <h2 class="mobile-panel-title">AI Assistant</h2>
      <span class="badge-pill ${statusConfigured === false ? '' : 'is-sage'}">
        ${icon('sparkles')}
        <span>${statusConfigured === false ? 'API Key Needed' : escapeHtml(modelName)}</span>
      </span>
    </header>
    <div class="mobile-panel-scroll">
      <div class="mobile-card" style="background:var(--powder-blue-soft);border-color:var(--powder-blue-border);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <div class="empty-state-icon" style="width:42px;height:42px;border-radius:12px;flex-shrink:0;">
              ${icon('bot')}
            </div>
            <div style="min-width:0;">
              <h3 style="font-size:15px;font-weight:600;">Conversa AI</h3>
              <p style="font-size:12.5px;color:var(--text-secondary);">All-in-One Chat, Code, Images, PDFs &amp; Web Search.</p>
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="mobile-open-conversa-btn" style="flex-shrink:0;min-height:40px;">
            Open
          </button>
        </div>
      </div>

      <div class="mobile-card">
        <h3 style="font-size:14.5px;font-weight:600;">Summarize a Conversation</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);">Tap any conversation below to generate an instant structured overview, decisions, and action items.</p>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${contacts.map((contact) => {
            const roomId = getRoomIdForContact(contact);
            return `
              <button type="button" class="request-card" style="width:100%;text-align:left;" data-ai-sum-room="${escapeHtml(roomId)}" data-ai-sum-name="${escapeHtml(contact.name)}">
                <div style="min-width:0;">
                  <div style="font-family:var(--font-heading);font-weight:600;color:var(--deep-slate);">${escapeHtml(contact.name)}</div>
                  <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(contact.role || 'Friend')}</div>
                </div>
                <span class="badge-pill is-blue">${icon('sparkles')} Summarize</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="mobile-card">
        <h3 style="font-size:14.5px;font-weight:600;">Quick Tips</h3>
        <ul class="summary-list" style="font-size:13px;color:var(--text-secondary);">
          <li>Tap the menu button on any message bubble to translate it into 12+ languages while keeping the original intact.</li>
          <li>Tap the sparkles icon next to the message box inside any chat for Friendly, Professional, and Casual smart reply chips.</li>
        </ul>
      </div>
    </div>
  `;

  container.querySelector('#mobile-open-conversa-btn')?.addEventListener('click', () => {
    navigateHash('#/conversa');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

  container.querySelectorAll('[data-ai-sum-room]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const roomId = btn.getAttribute('data-ai-sum-room');
      const name = btn.getAttribute('data-ai-sum-name');
      onOpenConversationSummary(roomId, name);
    });
  });
}
