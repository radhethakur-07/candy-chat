import { state } from './state.js';
import { icon } from './icons.js';
import { syncThemeToggleButtons } from './ui.js';

export function renderLandingView(root, { onOpenLogin, onOpenSignup, onOpenWorkspace }) {
  if (!root) return;
  const loggedIn = Boolean(state.isAuthenticated);

  root.innerHTML = `
    <div class="landing-page">
      <header class="landing-nav">
        <div class="landing-container landing-nav-inner">
          <a href="#/" class="landing-brand" aria-label="Candy Chat home">
            <img src="./assets/logo_.png" alt="Candy Chat logo" class="landing-logo" />
            <span class="landing-wordmark">Candy Chat</span>
          </a>

          <nav class="landing-nav-actions" aria-label="Landing navigation">
            <a href="#features" class="landing-nav-link" id="landing-features-link">Features</a>
            <button
              type="button"
              class="icon-btn theme-toggle-btn"
              data-theme-toggle
              title="Toggle dark/light theme"
              aria-label="Toggle color theme"
            ></button>
            ${loggedIn ? `
              <button type="button" class="btn btn-primary landing-nav-cta" id="landing-open-app-nav">
                <span>Open Chats</span>
                ${icon('arrowRight')}
              </button>
            ` : `
              <button type="button" class="btn btn-ghost landing-nav-signin" id="landing-signin-nav">Sign In</button>
              <button type="button" class="btn btn-primary landing-nav-cta" id="landing-signup-nav">Get Started</button>
            `}
          </nav>

          <div class="landing-mobile-controls">
            <button
              type="button"
              class="icon-btn theme-toggle-btn"
              data-theme-toggle
              title="Toggle dark/light theme"
              aria-label="Toggle color theme"
            ></button>
            <button
              type="button"
              class="icon-btn landing-menu-toggle"
              id="landing-mobile-menu-btn"
              aria-expanded="false"
              aria-controls="landing-mobile-drawer"
              aria-label="Toggle navigation menu"
            >
              ${icon('menu')}
            </button>
          </div>
        </div>

        <div class="landing-mobile-drawer" id="landing-mobile-drawer" hidden>
          <div class="landing-container landing-mobile-drawer-inner">
            <a href="#features" class="landing-mobile-link" id="landing-mobile-features-link">Features</a>
            ${loggedIn ? `
              <button type="button" class="btn btn-primary" id="landing-mobile-open-btn">
                <span>Open Chats</span>
                ${icon('arrowRight')}
              </button>
            ` : `
              <button type="button" class="btn btn-secondary" id="landing-mobile-signin-btn">Sign In</button>
              <button type="button" class="btn btn-primary" id="landing-mobile-signup-btn">Get Started</button>
            `}
          </div>
        </div>
      </header>

      <main>
        <!-- Hero + Tactile Bento Product Workspace Preview -->
        <section class="landing-hero">
          <div class="landing-container landing-hero-grid">
            <div class="landing-hero-copy">
              <span class="landing-eyebrow">
                ${icon('sparkles')}
                <span>Crafted Bento Messaging + Gemini AI</span>
              </span>

              <h1 class="landing-hero-title">
                Conversations that feel <span class="font-editorial">effortless.</span>
              </h1>

              <p class="landing-hero-desc">
                Stay connected, collaborate with friends, and communicate smarter with real-time messaging and built-in AI.
              </p>

              <div class="landing-hero-cta">
                ${loggedIn ? `
                  <button type="button" class="btn btn-primary landing-cta-btn" id="landing-hero-open">
                    <span>Open Candy Chat</span>
                    ${icon('arrowRight')}
                  </button>
                ` : `
                  <button type="button" class="btn btn-primary landing-cta-btn" id="landing-hero-signup">
                    <span>Get Started Free</span>
                    ${icon('arrowRight')}
                  </button>
                  <button type="button" class="btn btn-secondary landing-cta-btn" id="landing-hero-signin">
                    Sign In
                  </button>
                `}
              </div>

              <div class="landing-highlights">
                <span class="landing-highlight-item">${icon('check')} Instant Socket.IO rooms</span>
                <span class="landing-highlight-item">${icon('check')} Private groups &amp; friends</span>
                <span class="landing-highlight-item">${icon('check')} OTP &amp; JWT secured</span>
              </div>
            </div>

            <!-- Tactile Framed Bento Workspace Showcase -->
            <div class="landing-showcase-frame" aria-label="Candy Chat workspace preview">
              <div class="showcase-window">
                <aside class="showcase-sidebar">
                  <div class="showcase-sb-head">
                    <span class="showcase-sb-title">Conversations</span>
                    <span class="badge-pill is-sage showcase-live-pill">Live</span>
                  </div>

                  <div class="showcase-conv-list">
                    <div class="showcase-conv-item">
                      <div class="avatar avatar-sm avatar-global">${icon('globe')}</div>
                      <div class="showcase-conv-meta">
                        <div class="showcase-conv-name">Global Group</div>
                        <div class="showcase-conv-sub">Noah: Welcome to v2!</div>
                      </div>
                    </div>

                    <div class="showcase-conv-item is-selected">
                      <div class="avatar avatar-sm avatar-group">${icon('users')}</div>
                      <div class="showcase-conv-meta">
                        <div class="showcase-conv-name">Product Sprint</div>
                        <div class="showcase-conv-sub">Kenji shared an update</div>
                      </div>
                    </div>

                    <div class="showcase-conv-item">
                      <div class="avatar avatar-sm">M<span class="status-dot is-online"></span></div>
                      <div class="showcase-conv-meta">
                        <div class="showcase-conv-name">Maya Lin</div>
                        <div class="showcase-conv-sub">Can review the slides?</div>
                      </div>
                      <span class="badge-count">2</span>
                    </div>
                  </div>
                </aside>

                <div class="showcase-stage">
                  <div class="landing-preview-header">
                    <div class="showcase-peer">
                      <div class="avatar avatar-sm avatar-group">${icon('users')}</div>
                      <div>
                        <div class="showcase-peer-name">Product Sprint</div>
                        <div class="showcase-peer-status">
                          <span class="inline-status-dot"></span>
                          <span>4 members • 3 online</span>
                        </div>
                      </div>
                    </div>
                    <span class="badge-pill is-accent showcase-ai-pill">
                      ${icon('sparkles')}
                      <span>AI Summary</span>
                    </span>
                  </div>

                  <div class="landing-preview-body">
                    <div class="preview-msg is-in">
                      <div class="showcase-sender">Kenji • Tokyo</div>
                      <div class="preview-bubble">デザインレビューは午後3時に変更できますか？資料を更新しました。</div>
                      <div class="preview-ai-note">
                        <span class="preview-ai-tag">${icon('languages')} Japanese → English</span>
                        <span>Can we move the design review to 3 PM? I updated the deck.</span>
                      </div>
                      <div class="showcase-reactions">
                        <span class="showcase-react-pill">👍 3</span>
                        <span class="showcase-react-pill">🔥 2</span>
                      </div>
                    </div>

                    <div class="preview-msg is-out">
                      <div class="preview-bubble">3 PM works great — I pinned your deck link above.</div>
                    </div>

                    <div class="showcase-smart-replies">
                      <span class="showcase-sr-label">${icon('sparkles')} Smart Replies</span>
                      <div class="showcase-sr-chips">
                        <span class="showcase-sr-chip">Sounds good, see you at 3 PM!</span>
                        <span class="showcase-sr-chip">Reviewing the deck now.</span>
                      </div>
                    </div>
                  </div>

                  <div class="landing-preview-composer">
                    <span class="preview-composer-placeholder">Message Product Sprint...</span>
                    <div class="preview-composer-icons">
                      <span>${icon('smile')}</span>
                      <span>${icon('paperclip')}</span>
                      <span>${icon('mic')}</span>
                      <span class="preview-send-pill">${icon('send')}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Asymmetric 12-Col Bento Features Grid -->
        <section class="landing-features" id="features">
          <div class="landing-container">
            <div class="landing-section-head">
              <span class="landing-section-kicker">Designed as a Bento Studio</span>
              <h2 class="landing-section-title">Everything required for <span class="font-editorial">clear</span> conversations</h2>
              <p class="landing-section-sub">
                Focused real-time messaging modules and built-in Gemini AI utilities organized in calm, tactile containers.
              </p>
            </div>

            <div class="landing-bento-grid">
              <!-- Tile 1 (7 cols) -->
              <article class="landing-bento-card col-span-7">
                <div class="bento-top">
                  <div class="landing-feature-icon">${icon('messageSquare')}</div>
                  <span class="badge-pill is-sage">Socket.IO Live</span>
                </div>
                <h3>Real-time 1-on-1 &amp; private group rooms</h3>
                <p>
                  Connect instantly with friends, spin up private group spaces, or join the public Global Channel with live presence dots, typing indicators, and read receipts.
                </p>
                <div class="bento-mini-bar">
                  <span class="bento-chip"><span class="inline-status-dot"></span> Online status</span>
                  <span class="bento-chip">Typing sync</span>
                  <span class="bento-chip">Read receipts</span>
                  <span class="bento-chip">Friend requests</span>
                </div>
              </article>

              <!-- Tile 2 (5 cols - Accent Bento Card) -->
              <article class="landing-bento-card col-span-5 is-accent-card">
                <div class="bento-top">
                  <div class="landing-feature-icon is-accent">${icon('sparkles')}</div>
                  <span class="badge-pill is-accent">Gemini AI</span>
                </div>
                <h3>Inline translation, smart replies &amp; summaries</h3>
                <p>
                  Translate any message across languages inside the thread, summarize long group chats, or draft tone-matched replies cleanly.
                </p>
                <div class="bento-mini-bar">
                  <span class="bento-chip is-accent">8+ languages</span>
                  <span class="bento-chip is-accent">3 reply tones</span>
                </div>
              </article>

              <!-- Tile 3 (4 cols) -->
              <article class="landing-bento-card col-span-4">
                <div class="landing-feature-icon">${icon('mic')}</div>
                <h3>Voice-to-text &amp; emoji picker</h3>
                <p>
                  Dictate messages hands-free via Web Speech API or browse 8 searchable emoji categories and quick reaction pills.
                </p>
              </article>

              <!-- Tile 4 (4 cols) -->
              <article class="landing-bento-card col-span-4">
                <div class="landing-feature-icon">${icon('paperclip')}</div>
                <h3>Images, docs &amp; readable code</h3>
                <p>
                  Share compressed images with a clean lightbox, attach PDF or text files, and render clickable links plus monospace code spans.
                </p>
              </article>

              <!-- Tile 5 (4 cols) -->
              <article class="landing-bento-card col-span-4">
                <div class="landing-feature-icon">${icon('shieldCheck')}</div>
                <h3>Email OTP &amp; theme parity</h3>
                <p>
                  Authenticated sessions via OTP + JWT alongside Botanical Light and Deep Pine Dark themes tuned for readability.
                </p>
              </article>

              <!-- Tile 6 (Full-width 12 cols strip) -->
              <article class="landing-bento-card col-span-12 is-horizontal-card">
                <div class="bento-horiz-copy">
                  <div class="bento-top">
                    <div class="landing-feature-icon">${icon('search')}</div>
                    <span class="badge-pill">Workspace Productivity</span>
                  </div>
                  <h3>In-chat search, pinned announcements, forwarding &amp; saved bookmarks</h3>
                  <p>
                    Filter any room by text, sender, media, links, or date range. Quote-reply, edit messages, forward across rooms, pin announcements, and bookmark saved items.
                  </p>
                </div>
                <div class="bento-mini-bar">
                  <span class="bento-chip">${icon('reply')} Quote reply</span>
                  <span class="bento-chip">${icon('pin')} Pinned banner</span>
                  <span class="bento-chip">${icon('forward')} Forward rooms</span>
                  <span class="bento-chip">${icon('bookmark')} Saved drawer</span>
                </div>
              </article>
            </div>
          </div>
        </section>
      </main>

      <footer class="landing-footer">
        <div class="landing-container landing-footer-inner">
          <div class="landing-footer-brand">
            <img src="./assets/logo_.png" alt="" class="landing-footer-logo" />
            <div>
              <div class="landing-footer-name">Candy Chat</div>
              <p class="landing-footer-note">Crafted Bento messaging workspace &amp; built-in Gemini AI.</p>
            </div>
          </div>

          <div class="landing-footer-links">
            <a href="#features" id="landing-footer-features">Features</a>
            ${loggedIn ? `
              <button type="button" id="landing-footer-open">Open Chats</button>
            ` : `
              <button type="button" id="landing-footer-signin">Sign In</button>
              <button type="button" id="landing-footer-signup">Create Account</button>
            `}
          </div>
        </div>
      </footer>
    </div>
  `;

  syncThemeToggleButtons();

  const drawer = root.querySelector('#landing-mobile-drawer');
  const menuBtn = root.querySelector('#landing-mobile-menu-btn');
  const toggleMobileMenu = (forceOpen) => {
    if (!drawer || !menuBtn) return;
    const isOpen = typeof forceOpen === 'boolean' ? forceOpen : drawer.hidden;
    drawer.hidden = !isOpen;
    menuBtn.setAttribute('aria-expanded', String(isOpen));
    menuBtn.innerHTML = icon(isOpen ? 'x' : 'menu');
  };

  menuBtn?.addEventListener('click', () => toggleMobileMenu());

  const scrollToFeatures = (e) => {
    e.preventDefault();
    toggleMobileMenu(false);
    root.querySelector('#features')?.scrollIntoView({ behavior: 'smooth' });
  };

  root.querySelector('#landing-features-link')?.addEventListener('click', scrollToFeatures);
  root.querySelector('#landing-mobile-features-link')?.addEventListener('click', scrollToFeatures);
  root.querySelector('#landing-footer-features')?.addEventListener('click', scrollToFeatures);

  root.querySelector('#landing-signin-nav')?.addEventListener('click', onOpenLogin);
  root.querySelector('#landing-hero-signin')?.addEventListener('click', onOpenLogin);
  root.querySelector('#landing-mobile-signin-btn')?.addEventListener('click', onOpenLogin);
  root.querySelector('#landing-footer-signin')?.addEventListener('click', onOpenLogin);

  root.querySelector('#landing-signup-nav')?.addEventListener('click', onOpenSignup);
  root.querySelector('#landing-hero-signup')?.addEventListener('click', onOpenSignup);
  root.querySelector('#landing-mobile-signup-btn')?.addEventListener('click', onOpenSignup);
  root.querySelector('#landing-footer-signup')?.addEventListener('click', onOpenSignup);

  root.querySelector('#landing-open-app-nav')?.addEventListener('click', onOpenWorkspace);
  root.querySelector('#landing-hero-open')?.addEventListener('click', onOpenWorkspace);
  root.querySelector('#landing-mobile-open-btn')?.addEventListener('click', onOpenWorkspace);
  root.querySelector('#landing-footer-open')?.addEventListener('click', onOpenWorkspace);
}
