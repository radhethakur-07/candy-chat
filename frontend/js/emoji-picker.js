import { STORAGE_KEYS } from './config.js';
import { EMOJI_CATEGORIES } from './emoji-data.js';
import { escapeHtml } from './ui.js';
import { icon } from './icons.js';

const MAX_RECENT = 24;

let activeCategoryId = 'smileys';
let searchTerm = '';

export function getRecentEmojis() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.RECENT_EMOJIS);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function recordRecentEmoji(emoji) {
  if (!emoji) return;
  const next = [emoji, ...getRecentEmojis().filter((e) => e !== emoji)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEYS.RECENT_EMOJIS, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function buildGridMarkup() {
  const recent = getRecentEmojis();
  const query = searchTerm.trim().toLowerCase();

  if (query) {
    const matches = [];
    const seen = new Set();
    for (const cat of EMOJI_CATEGORIES) {
      for (const item of cat.items) {
        if (!seen.has(item.e) && (item.k.includes(query) || item.e.includes(query) || cat.label.toLowerCase().includes(query))) {
          seen.add(item.e);
          matches.push(item);
        }
      }
    }
    if (matches.length === 0) {
      return `<p class="empty-state-desc" style="padding:24px 8px;text-align:center;">No emojis match "${escapeHtml(searchTerm)}".</p>`;
    }
    return `
      <div class="emoji-section-title">Search Results (${matches.length})</div>
      <div class="emoji-grid">
        ${matches.map((m) => `<button type="button" class="emoji-cell" data-emoji="${escapeHtml(m.e)}" title="${escapeHtml(m.k)}">${m.e}</button>`).join('')}
      </div>
    `;
  }

  let html = '';
  if (activeCategoryId === 'recent') {
    if (recent.length === 0) {
      return '<p class="empty-state-desc" style="padding:24px 8px;text-align:center;">Recently used emojis will appear here.</p>';
    }
    return `
      <div class="emoji-section-title">Recently Used</div>
      <div class="emoji-grid">
        ${recent.map((e) => `<button type="button" class="emoji-cell" data-emoji="${escapeHtml(e)}">${e}</button>`).join('')}
      </div>
    `;
  }

  if (activeCategoryId === 'smileys' && recent.length > 0) {
    html += `
      <div class="emoji-section-title">Recently Used</div>
      <div class="emoji-grid">
        ${recent.slice(0, 16).map((e) => `<button type="button" class="emoji-cell" data-emoji="${escapeHtml(e)}">${e}</button>`).join('')}
      </div>
    `;
  }

  const activeCategory = EMOJI_CATEGORIES.find((c) => c.id === activeCategoryId) || EMOJI_CATEGORIES[0];
  html += `
    <div class="emoji-section-title">${escapeHtml(activeCategory.label)}</div>
    <div class="emoji-grid">
      ${activeCategory.items.map((m) => `<button type="button" class="emoji-cell" data-emoji="${escapeHtml(m.e)}" title="${escapeHtml(m.k)}">${m.e}</button>`).join('')}
    </div>
  `;
  return html;
}

export function renderEmojiPicker(container, { onSelect, onClose }) {
  if (!container) return;

  const recent = getRecentEmojis();
  const isMobile = window.innerWidth < 768;

  container.innerHTML = `
    ${isMobile ? '<div class="modal-backdrop" data-emoji-backdrop style="z-index:calc(var(--z-modal) - 1);"></div>' : ''}
    <div class="emoji-popover" role="dialog" aria-label="Emoji picker">
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="emoji-picker-search" style="display:flex;align-items:center;gap:8px;">
        <div class="input-wrap" style="flex:1;">
          <span class="input-icon">${icon('search')}</span>
          <input
            type="search"
            id="emoji-search-input"
            class="text-input has-left-icon"
            placeholder="Search emojis..."
            value="${escapeHtml(searchTerm)}"
          />
        </div>
        <button type="button" class="icon-btn" data-emoji-close aria-label="Close emoji picker">${icon('x')}</button>
      </div>
      <div class="emoji-cat-tabs" role="tablist" aria-label="Emoji categories">
        ${recent.length > 0 ? `
          <button
            type="button"
            class="emoji-cat-tab ${activeCategoryId === 'recent' ? 'is-active' : ''}"
            data-emoji-cat="recent"
            title="Recently used"
            aria-label="Recently used"
          >🕒</button>
        ` : ''}
        ${EMOJI_CATEGORIES.map((cat) => `
          <button
            type="button"
            class="emoji-cat-tab ${activeCategoryId === cat.id ? 'is-active' : ''}"
            data-emoji-cat="${cat.id}"
            title="${escapeHtml(cat.label)}"
            aria-label="${escapeHtml(cat.label)}"
          >${cat.tabIcon}</button>
        `).join('')}
      </div>
      <div class="emoji-grid-scroll" id="emoji-grid-container">
        ${buildGridMarkup()}
      </div>
    </div>
  `;

  const gridContainer = container.querySelector('#emoji-grid-container');
  const searchInput = container.querySelector('#emoji-search-input');

  const bindEmojiButtons = () => {
    gridContainer?.querySelectorAll('[data-emoji]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emoji = btn.getAttribute('data-emoji');
        if (!emoji) return;
        recordRecentEmoji(emoji);
        onSelect(emoji);
      });
    });
  };

  bindEmojiButtons();

  searchInput?.addEventListener('input', (e) => {
    searchTerm = e.target.value;
    if (gridContainer) {
      gridContainer.innerHTML = buildGridMarkup();
      bindEmojiButtons();
    }
  });

  container.querySelectorAll('[data-emoji-cat]').forEach((tab) => {
    tab.addEventListener('click', () => {
      activeCategoryId = tab.getAttribute('data-emoji-cat');
      searchTerm = '';
      if (searchInput) searchInput.value = '';
      container.querySelectorAll('[data-emoji-cat]').forEach((t) => {
        t.classList.toggle('is-active', t.getAttribute('data-emoji-cat') === activeCategoryId);
      });
      if (gridContainer) {
        gridContainer.innerHTML = buildGridMarkup();
        bindEmojiButtons();
      }
    });
  });

  container.querySelector('[data-emoji-close]')?.addEventListener('click', onClose);
  container.querySelector('[data-emoji-backdrop]')?.addEventListener('click', onClose);
}
