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
        <!-- Editorial Hero + Authentic Workspace Product Preview -->
        <section class="landing-hero">
          <div class="landing-container landing-hero-grid">
            <div class="landing-hero-copy">
              <span class="landing-eyebrow">
                ${icon('sparkles')}
                <span>Real-Time Messaging &amp; Built-In Gemini AI</span>
              </span>

              <h1 class="landing-hero-title">
                Conversations that feel effortless.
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

            <!-- Realistic Product UI Preview -->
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
                    <span class="badge-pill is-coral showcase-ai-pill">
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

        <!-- Asymmetric Bento Features Section -->
        <section class="landing-features" id="features">
          <div class="landing-container">
            <div class="landing-section-head">
              <span class="landing-section-kicker">Everything included</span>
              <h2 class="landing-section-title">Crafted for clear, fast communication</h2>
              <p class="landing-section-sub">
                Focused real-time messaging tools and helpful Gemini AI utilities, built without clutter.
              </p>
            </div>

            <div class="landing-bento-grid">
              <article class="landing-bento-card is-span-2">
                <div class="bento-top">
                  <div class="landing-feature-icon">${icon('messageSquare')}</div>
                  <span class="badge-pill is-sage">Socket.IO Live</span>
                </div>
                <h3>Real-time direct &amp; private group chats</h3>
                <p>
                  Message friends 1-on-1 or spin up private groups and join the public Global Channel — complete with live online indicators, typing presence, and read receipts.
                </p>
                <div class="bento-tags">
                  <span>Online presence</span>
                  <span>Typing indicators</span>
                  <span>Read receipts</span>
                  <span>Friend requests</span>
                </div>
              </article>

              <article class="landing-bento-card is-accent-card">
                <div class="bento-top">
                  <div class="landing-feature-icon is-coral">${icon('sparkles')}</div>
                  <span class="badge-pill is-coral">Gemini AI</span>
                </div>
                <h3>Translate, summarize &amp; draft replies</h3>
                <p>
                  Translate any message inline across languages, summarize long discussions into key takeaways, or generate tone-tailored smart replies without leaving the thread.
                </p>
                <div class="bento-tags">
                  <span>Inline translation</span>
                  <span>Smart replies</span>
                  <span>AI summaries</span>
                </div>
              </article>

              <article class="landing-bento-card">
                <div class="landing-feature-icon">${icon('mic')}</div>
                <h3>Voice-to-text &amp; emoji picker</h3>
                <p>
                  Dictate messages hands-free in supported browsers or browse 8 searchable emoji categories and quick message reactions.
                </p>
              </article>

              <article class="landing-bento-card">
                <div class="landing-feature-icon">${icon('paperclip')}</div>
                <h3>Images, documents &amp; inline links</h3>
                <p>
                  Share compressed photos with lightbox preview, send PDF or text documents, and keep links and inline code legible.
                </p>
              </article>

              <article class="landing-bento-card is-span-2">
                <div class="bento-top">
                  <div class="landing-feature-icon">${icon('search')}</div>
                  <span class="badge-pill">Workspace Tools</span>
                </div>
                <h3>In-chat search, reactions, replies, pinned &amp; saved messages</h3>
                <p>
                  Filter conversations by media, links, sender, or date range. Reply with quoted context, edit recent messages, react with emojis, forward across chats, pin announcements, and bookmark saved messages.
                </p>
                <div class="bento-tags">
                  <span>Reply &amp; edit</span>
                  <span>Forward to chats</span>
                  <span>Pinned banner</span>
                  <span>Saved bookmarks</span>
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
              <p class="landing-footer-note">Real-time messaging, private groups &amp; built-in Gemini AI.</p>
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
