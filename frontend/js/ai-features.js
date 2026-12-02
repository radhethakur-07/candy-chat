import { AI_LANGUAGES } from './config.js';
import { aiApi } from './api.js';
import { state, getAllContacts, getRoomIdForContact } from './state.js';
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
      <div class="stack-md">
        <div class="ai-source-box">
          <div class="ai-source-label">Original Message</div>
          <div class="ai-source-text">${escapeHtml(snippet)}</div>
        </div>

        <div>
          <div class="field-label ai-field-space">Select Target Language</div>
          <div class="lang-grid">
            ${AI_LANGUAGES.map((lang) => `
              <button type="button" class="lang-option-btn" data-lang-choice="${escapeHtml(lang.name)}">
                <span>${escapeHtml(lang.name)}</span>
                <span class="lang-native">${escapeHtml(lang.native)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <form id="custom-lang-form" class="add-friend-form">
          <input
            type="text"
            id="custom-lang-input"
            class="text-input add-friend-input"
            maxlength="40"
            placeholder="Or type another language (e.g. Italian, Korean)..."
          />
          <button type="submit" class="btn btn-primary add-friend-btn">Translate</button>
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
      <div class="stack-md" id="ai-summary-body">
        <div class="ai-loading-row">
          <div class="spinner spinner-sm"></div>
          <span>Analyzing conversation messages with Gemini AI...</span>
        </div>
        <div class="skeleton sk-card-md"></div>
        <div class="skeleton sk-line-md"></div>
        <div class="skeleton sk-line-lg"></div>
        <div class="skeleton sk-line-sm"></div>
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
        <div class="ai-loading-row">
          <div class="spinner spinner-sm"></div>
          <span>Generating concise conversation summary...</span>
        </div>
        <div class="skeleton sk-card-md"></div>
        <div class="skeleton sk-line-md"></div>
        <div class="skeleton sk-line-lg"></div>
      `;
    }

    try {
      const res = await aiApi.summarize({ chatId, limit: 120 });
      if (!bodyEl) return;

      const metaNote = res?.meta?.note || '';
      const isPartial = Boolean(res?.meta?.isPartial);

      bodyEl.innerHTML = `
        ${metaNote ? `
          <div class="summary-meta-wrap">
            <span class="badge-pill ${isPartial ? 'is-coral' : 'is-sage'}">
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
        <div class="empty-state">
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
          <button type="button" class="icon-btn smart-close-btn" data-smart-close aria-label="Close smart replies">${icon('x')}</button>
        </div>
        <div class="smart-reply-cards">
          <div class="skeleton sk-chip"></div>
          <div class="skeleton sk-chip"></div>
          <div class="skeleton sk-chip"></div>
        </div>
      </div>
    `;
  }

  if (data.error) {
    return `
      <div class="smart-reply-panel is-error">
        <div class="smart-reply-header">
          <div class="smart-reply-title">${icon('alertCircle')} <span>Smart Reply Unavailable</span></div>
          <button type="button" class="icon-btn smart-close-btn" data-smart-close aria-label="Close smart replies">${icon('x')}</button>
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
        <div class="smart-reply-actions">
          <button type="button" class="icon-btn smart-close-btn" data-smart-refresh title="Refresh suggestions" aria-label="Refresh smart replies">${icon('refresh')}</button>
          <button type="button" class="icon-btn smart-close-btn" data-smart-close aria-label="Close smart replies">${icon('x')}</button>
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
      <span class="badge-pill ${statusConfigured === false ? '' : 'is-coral'}">
        ${icon('sparkles')}
        <span>${statusConfigured === false ? 'API Key Needed' : escapeHtml(modelName)}</span>
      </span>
    </header>
    <div class="mobile-panel-scroll">
      <div class="mobile-card">
        <div class="row-center">
          <div class="empty-state-icon ai-hub-icon">
            ${icon('sparkles')}
          </div>
          <div>
            <h3 class="card-title-sm">Gemini AI in Candy Chat</h3>
            <p class="card-sub-sm">Translate messages, summarize chats, and craft contextual replies.</p>
          </div>
        </div>
      </div>

      <div class="mobile-card">
        <h3 class="card-title-sm">Summarize a Conversation</h3>
        <p class="card-sub-sm">Select any conversation below to generate an instant structured overview, decisions, and next steps.</p>
        <div class="stack-sm">
          ${contacts.map((contact) => {
            const roomId = getRoomIdForContact(contact);
            return `
              <button type="button" class="request-card request-card-btn" data-ai-sum-room="${escapeHtml(roomId)}" data-ai-sum-name="${escapeHtml(contact.name)}">
                <div class="ai-conv-meta">
                  <div class="ai-conv-name text-truncate">${escapeHtml(contact.name)}</div>
                  <div class="ai-conv-role">${escapeHtml(contact.role || 'Friend')}</div>
                </div>
                <span class="badge-pill is-coral">${icon('sparkles')} Summarize</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="mobile-card">
        <h3 class="card-title-sm">Quick Tips</h3>
        <ul class="summary-list">
          <li>Tap the actions button on any message bubble to translate it into 12+ languages while keeping the original intact.</li>
          <li>Tap the sparkles icon inside the composer bar for Friendly, Professional, and Casual smart reply options.</li>
        </ul>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-ai-sum-room]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const roomId = btn.getAttribute('data-ai-sum-room');
      const name = btn.getAttribute('data-ai-sum-name');
      onOpenConversationSummary(roomId, name);
    });
  });
}
