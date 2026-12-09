import { icon } from './icons.js';
import { escapeHtml } from './ui.js';

function renderPromoIllustration() {
  return `
    <div class="promo-art-cluster" aria-hidden="true">
      <svg class="promo-art-svg" viewBox="0 0 128 112" fill="none">
        <!-- Decorative Candy -->
        <g transform="translate(46 4) rotate(-10)">
          <path d="M12 18 2 9v18l10-9Z" fill="#FF855E" stroke="#171C24" stroke-width="2" stroke-linejoin="round"/>
          <path d="M52 18 62 9v18l-10-9Z" fill="#FF855E" stroke="#171C24" stroke-width="2" stroke-linejoin="round"/>
          <rect x="13" y="7" width="38" height="22" rx="11" fill="#D5D2FF" stroke="#171C24" stroke-width="2"/>
          <path d="M24 8.5c2 5.5 2 13.5 0 19M34 8.5c2 5.5 2 13.5 0 19" stroke="#7AE0B8" stroke-width="4" stroke-linecap="round"/>
        </g>

        <!-- Dashed Flight Path -->
        <path d="M12 88C34 98 62 92 78 78" stroke="#171C24" stroke-opacity="0.35" stroke-width="1.75" stroke-dasharray="4 4" stroke-linecap="round"/>

        <!-- Folded Coral Paper Plane Badge -->
        <g transform="translate(8 46) rotate(-8)">
          <rect x="0" y="0" width="38" height="38" rx="19" fill="#FF8D68" stroke="#171C24" stroke-width="2"/>
          <path d="M27 11 18.5 27.5 16 19.5 8 17 27 11Z" fill="#FFFDF7" stroke="#171C24" stroke-width="1.75" stroke-linejoin="round"/>
          <path d="M27 11 16 19.5" stroke="#171C24" stroke-width="1.75" stroke-linecap="round"/>
        </g>

        <!-- Globe Medallion -->
        <g transform="translate(66 50)">
          <circle cx="26" cy="26" r="24" fill="#CFE2FF" stroke="#171C24" stroke-width="2"/>
          <circle cx="26" cy="26" r="15" fill="#7DE0B8" stroke="#171C24" stroke-width="1.75"/>
          <ellipse cx="26" cy="26" rx="7.5" ry="15" fill="none" stroke="#171C24" stroke-width="1.5"/>
          <path d="M11.5 26h29M14 19h24M14 33h24" stroke="#171C24" stroke-width="1.4" stroke-linecap="round"/>
        </g>

        <!-- Subtle Sparkle Accents -->
        <circle cx="30" cy="24" r="3.5" fill="#FFE066" stroke="#171C24" stroke-width="1.5"/>
        <circle cx="116" cy="48" r="3" fill="#7DE0B8" stroke="#171C24" stroke-width="1.5"/>
      </svg>
    </div>
  `;
}

export function renderTopPromoCard() {
  return `
    <article class="promo-hero-card">
      <div class="promo-brand">
        <span class="promo-logo-badge">
          <img src="./assets/logo_.png" alt="" width="24" height="24" decoding="sync" class="promo-logo-img" />
        </span>
        <span class="promo-brand-name">Candy Chat</span>
      </div>

      <div class="promo-hero-body">
        <div class="promo-copy-col">
          <h2 class="promo-headline">
            Talk <span class="promo-highlight-word">naturally<svg class="promo-underline-svg" viewBox="0 0 148 12" fill="none" aria-hidden="true"><path d="M3 8.5C38 2.5 104 2.5 145 7.5" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/></svg></span>
            <br />across languages.
          </h2>
          <p class="promo-description">
            Real-time direct chats, private groups, instant message translation, and context-aware replies in one warm space.
          </p>
        </div>
        ${renderPromoIllustration()}
      </div>
    </article>
  `;
}

function renderChatMessageBubble({ author = '', text, outgoing = false, replyMeta = '' }) {
  return `
    <div class="preview-msg-group ${outgoing ? 'is-outgoing' : 'is-incoming'}">
      ${author ? `<span class="preview-sender-tag">${escapeHtml(author)}</span>` : ''}
      <div class="preview-bubble ${outgoing ? 'is-mint' : 'is-cream'}">
        ${replyMeta ? `<span class="preview-reply-label">${icon('reply')}<span>${escapeHtml(replyMeta)}</span></span>` : ''}
        <p class="preview-bubble-text">${escapeHtml(text)}</p>
      </div>
    </div>
  `;
}

function renderTranslationBubble({ sourceLang, targetLang, translatedText }) {
  return `
    <div class="preview-msg-group is-incoming preview-translation-branch">
      <span class="preview-branch-arrow" aria-hidden="true">${icon('reply')}</span>
      <div class="preview-bubble is-translated">
        <div class="preview-lang-route">
          ${icon('languages')}
          <span>${escapeHtml(sourceLang)} &rarr; ${escapeHtml(targetLang)}</span>
        </div>
        <p class="preview-bubble-text">${escapeHtml(translatedText)}</p>
      </div>
    </div>
  `;
}

export function renderChatPreviewCard() {
  return `
    <article class="chat-preview-card" aria-label="Live translated conversation preview">
      <div class="chat-preview-topbar">
        <span class="preview-avatar" aria-hidden="true">H</span>
        <div class="preview-peer-text">
          <span class="preview-peer-name">Hariom &bull; Design</span>
          <span class="preview-peer-sub">Paris &middot; French conversation</span>
        </div>
      </div>

      <div class="chat-preview-stream">
        ${renderChatMessageBubble({
          author: 'Hariom',
          text: 'On se retrouve à 15h pour finaliser le prototype ?'
        })}

        ${renderTranslationBubble({
          sourceLang: 'French',
          targetLang: 'English',
          translatedText: 'Shall we meet at 3 PM to finalize the prototype?'
        })}

        ${renderChatMessageBubble({
          outgoing: true,
          replyMeta: 'Replying to Hariom',
          text: 'Works for me — sending the deck notes now.'
        })}
      </div>

      <div class="chat-preview-footer">
        <div class="preview-delivery-meta">
          ${icon('checkDouble')}
          <span>Delivered &bull; 14:42</span>
        </div>
      </div>
    </article>
  `;
}

export function renderInstantMessagingCard() {
  return `
    <article class="feature-messaging-card">
      <div class="messaging-card-content">
        <h3 class="messaging-card-title">Instant Messaging</h3>
        <p class="messaging-card-desc">
          Live DMs, shared group rooms, typing cues, and quick emoji reactions.
        </p>
      </div>
      <div class="messaging-card-art" aria-hidden="true">
        <svg viewBox="0 0 96 86" fill="none" class="messaging-art-svg">
          <!-- Back Mint Bubble -->
          <rect x="6" y="8" width="54" height="36" rx="13" fill="#FFFDF7" stroke="#171C24" stroke-width="2"/>
          <path d="M18 44v9l10-9" fill="#FFFDF7" stroke="#171C24" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="24" cy="26" r="3" fill="#169868"/>
          <circle cx="33" cy="26" r="3" fill="#169868"/>
          <circle cx="42" cy="26" r="3" fill="#169868"/>

          <!-- Front Coral Bubble -->
          <rect x="34" y="34" width="56" height="36" rx="13" fill="#FF8E6B" stroke="#171C24" stroke-width="2"/>
          <path d="M74 70v9l-10-9" fill="#FF8E6B" stroke="#171C24" stroke-width="2" stroke-linejoin="round"/>
          <path d="M62 47c-1.8-2.2-5.4-1.8-6.4 1-.8 2.2.8 4.9 6.4 8.8 5.6-3.9 7.2-6.6 6.4-8.8-1-2.8-4.6-3.2-6.4-1Z" fill="#FFFDF7" stroke="#171C24" stroke-width="1.6" stroke-linejoin="round"/>

          <!-- Accent Yellow Sparkle -->
          <circle cx="78" cy="18" r="5" fill="#FFE066" stroke="#171C24" stroke-width="1.75"/>
        </svg>
      </div>
    </article>
  `;
}

export function renderVerifiedAccountsCard() {
  return `
    <article class="feature-verified-card">
      <div class="verified-seal-wrap" aria-hidden="true">
        <svg viewBox="0 0 84 86" fill="none" class="verified-art-svg">
          <circle cx="42" cy="43" r="35" fill="#FFFDF7" fill-opacity="0.58" stroke="#171C24" stroke-opacity="0.22" stroke-width="1.5" stroke-dasharray="4 4"/>
          <!-- Shield -->
          <path d="M42 13 21 21.5v17.2c0 14.2 8.9 26.8 21 31.8 12.1-5 21-17.6 21-31.8V21.5L42 13Z" fill="#B8C2FF" stroke="#171C24" stroke-width="2" stroke-linejoin="round"/>
          <path d="M33.5 41.5 39.5 47.5 51.5 34.5" stroke="#171C24" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
          <!-- Floating Yellow Padlock -->
          <g transform="translate(5 44)">
            <path d="M7 10V7a5 5 0 0 1 10 0v3" stroke="#171C24" stroke-width="2" stroke-linecap="round"/>
            <rect x="2" y="10" width="20" height="16" rx="5" fill="#FFE066" stroke="#171C24" stroke-width="2"/>
            <circle cx="12" cy="18" r="2.1" fill="#171C24"/>
          </g>
        </svg>
      </div>
      <div class="verified-card-content">
        <h3 class="verified-card-title">Verified Accounts</h3>
        <p class="verified-card-desc">
          Email confirmation codes and protected token sessions for every account.
        </p>
      </div>
    </article>
  `;
}

export function renderAuthShowcase() {
  return `
    <div class="auth-showcase">
      ${renderTopPromoCard()}
      ${renderChatPreviewCard()}
      <div class="auth-showcase-features">
        ${renderInstantMessagingCard()}
        ${renderVerifiedAccountsCard()}
      </div>
    </div>
  `;
}
