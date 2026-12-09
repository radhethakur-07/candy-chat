import { state } from './state.js';
import { icon } from './icons.js';
import { syncThemeToggleButtons } from './ui.js';

export function renderLandingView(root, { onOpenLogin, onOpenSignup, onOpenWorkspace, onOpenJoinTemp }) {
  if (!root) return;
  const loggedIn = Boolean(state.isAuthenticated);

  root.innerHTML = `
    <div class="landing-page">
      <header class="landing-nav">
        <div class="landing-container landing-nav-inner">
          <a href="#/" class="landing-brand" aria-label="Candy Chat home">
            <span class="landing-logo-badge">
              <img src="./assets/logo_.png" alt="Candy Chat logo" class="landing-logo" />
            </span>
            <span class="landing-wordmark">Candy Chat</span>
          </a>

          <nav class="landing-nav-actions" aria-label="Landing navigation">
            <a href="#features" class="landing-nav-link" id="landing-features-link">Features</a>
            <button type="button" class="landing-nav-link" id="landing-temp-nav">Temporary Chat</button>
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
              <button type="button" class="btn btn-secondary landing-nav-signin" id="landing-signin-nav">Sign In</button>
              <button type="button" class="btn btn-primary landing-nav-cta" id="landing-signup-nav">
                <span>Get Started</span>
                ${icon('arrowRight')}
              </button>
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
            <button type="button" class="btn btn-secondary" id="landing-mobile-temp-btn">
              ${icon('clock')}
              <span>Join Temporary Room ID</span>
            </button>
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
        <!-- Hero + Tactile Candy Pop Studio Workspace Preview -->
        <section class="landing-hero">
          <div class="landing-container landing-hero-grid">
            <div class="landing-hero-copy">
              <h1 class="landing-hero-title">
                Conversations that feel <span class="font-editorial">effortless.</span>
              </h1>

              <p class="landing-hero-desc">
                Message friends one-on-one, collaborate in private groups, and communicate clearly across languages in a vivid, joyful workspace.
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
                  <button type="button" class="btn btn-secondary landing-cta-btn landing-cta-butter" id="landing-hero-signin">
                    Sign In
                  </button>
                `}
                <button type="button" class="btn btn-secondary landing-cta-btn" id="landing-hero-join-temp">
                  ${icon('clock')}
                  <span>Join with Room ID</span>
                </button>
              </div>
            </div>

            <!-- Tactile Framed Maximalist Workspace Showcase -->
            <div class="landing-showcase-frame" aria-label="Candy Chat workspace preview">
              <div class="showcase-window">
                <div class="showcase-titlebar" aria-hidden="true">
                  <div class="showcase-titlebar-left">
                    <span class="showcase-brand-dot is-coral"></span>
                    <span class="showcase-brand-dot is-butter"></span>
                    <span class="showcase-brand-dot is-mint"></span>
                    <span class="showcase-titlebar-name">Candy Chat Studio</span>
                  </div>
                </div>

                <div class="showcase-shell">
                  <aside class="showcase-sidebar">
                    <div class="showcase-sb-head">
                      <span class="showcase-sb-title">Conversations</span>
                      <span class="showcase-sb-count">3</span>
                    </div>

                    <div class="showcase-conv-list">
                      <div class="showcase-conv-item">
                        <div class="avatar avatar-sm avatar-global">
                          <img src="./assets/global-group.png" alt="Global Group" class="avatar-img avatar-img-contain" />
                        </div>
                        <div class="showcase-conv-meta">
                          <div class="showcase-conv-name">Global Group</div>
                          <div class="showcase-conv-sub">Noah: Welcome to v2!</div>
                        </div>
                      </div>

                      <div class="showcase-conv-item is-selected">
                        <div class="avatar avatar-sm avatar-group">
                          <img src="./assets/user-group.png" alt="Product Sprint" class="avatar-img avatar-img-contain" />
                        </div>
                        <div class="showcase-conv-meta">
                          <div class="showcase-conv-name">Product Sprint</div>
                          <div class="showcase-conv-sub">Sherlin shared an update</div>
                        </div>
                      </div>

                      <div class="showcase-conv-item">
                        <div class="avatar avatar-sm">
                          <img src="./assets/profile.png" alt="Hariom Thakur" class="avatar-img avatar-img-contain" />
                          <span class="status-dot is-online"></span>
                        </div>
                        <div class="showcase-conv-meta">
                          <div class="showcase-conv-name">Hariom Thakur</div>
                          <div class="showcase-conv-sub">Can review the slides?</div>
                        </div>
                        <span class="badge-count is-coral">2</span>
                      </div>
                    </div>
                  </aside>

                  <div class="showcase-stage">
                    <div class="landing-preview-header">
                      <div class="showcase-peer">
                        <div class="avatar avatar-sm avatar-group">
                          <img src="./assets/user-group.png" alt="Product Sprint" class="avatar-img avatar-img-contain" />
                        </div>
                        <div>
                          <div class="showcase-peer-name">Product Sprint</div>
                          <div class="showcase-peer-status">
                            <span>4 members • 3 online</span>
                          </div>
                        </div>
                      </div>
                      <span class="showcase-header-chip">Summary</span>
                    </div>

                    <div class="landing-preview-body">
                      <div class="preview-msg is-in">
                        <div class="showcase-sender">Sherlin • India</div>
                        <div class="preview-bubble">デザインレビューは午後3時に変更できますか？資料を更新しました。</div>
                        <div class="preview-ai-note">
                          <span class="preview-ai-tag">Japanese → English</span>
                          <span>Can we move the design review to 3 PM? I updated the deck.</span>
                        </div>
                      </div>

                      <div class="preview-msg is-out">
                        <div class="preview-bubble">3 PM works great — I pinned your deck link above.</div>
                      </div>

                      <div class="showcase-smart-replies">
                        <span class="showcase-sr-label">Smart Replies</span>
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
          </div>
        </section>

        <!-- Color-Blocked Candy Capability Band -->
        <section class="landing-band" aria-label="Workspace highlights">
          <div class="landing-container landing-band-grid">
            <div class="landing-band-item">
              <strong class="band-title">Real-Time Rooms</strong>
              <span class="band-copy">Instant delivery &amp; presence</span>
            </div>
            <div class="landing-band-item">
              <strong class="band-title">Thread Translation</strong>
              <span class="band-copy">Inline side-by-side clarity</span>
            </div>
            <div class="landing-band-item">
              <strong class="band-title">Smart Replies &amp; Summaries</strong>
              <span class="band-copy">Fast context &amp; catch-up recaps</span>
            </div>
            <div class="landing-band-item">
              <strong class="band-title">Saved Vault</strong>
              <span class="band-copy">Pin, search &amp; bookmark notes</span>
            </div>
          </div>
        </section>

        <!-- Asymmetric Color-Blocked 12-Col Bento Features Grid -->
        <section class="landing-features" id="features">
          <div class="landing-container">
            <div class="landing-section-head">
              <h2 class="landing-section-title">Everything required for <span class="font-editorial">clear</span> conversations</h2>
              <p class="landing-section-sub">
                Direct messages, private groups, and built-in language tools organized vividly in one tactile workspace.
              </p>
            </div>

            <div class="landing-bento-grid">
              <!-- Tile 1 (7 cols - Mint Crown Bento) -->
              <article class="landing-bento-card col-span-7 is-mint-card">
                <div class="bento-top">
                  <div class="bento-asset-frame is-mint">
                    <img src="./assets/group.png" alt="" class="bento-asset-img" />
                  </div>
                </div>
                <h3>Direct &amp; private group rooms</h3>
                <p>
                  Connect with friends, create private group chats, or join the public Global Channel with online status, typing indicators, and read receipts.
                </p>
              </article>

              <!-- Tile 2 (5 cols - Coral Block Bento) -->
              <article class="landing-bento-card col-span-5 is-coral-card">
                <div class="bento-top">
                  <div class="bento-asset-frame is-coral">
                    <img src="./assets/smart-reply.png" alt="" class="bento-asset-img" />
                  </div>
                </div>
                <h3>Inline translation, smart replies &amp; summaries</h3>
                <p>
                  Translate any message across languages inside the thread, summarize long group chats, or draft quick contextual replies cleanly.
                </p>
              </article>

              <!-- Tile 3 (4 cols - Butter Bento) -->
              <article class="landing-bento-card col-span-4 is-butter-card">
                <div class="bento-top">
                  <div class="bento-asset-frame is-butter">
                    <img src="./assets/microphone.png" alt="" class="bento-asset-img" />
                  </div>
                  <div class="bento-asset-frame is-cream">
                    <img src="./assets/emoji.png" alt="" class="bento-asset-img" />
                  </div>
                </div>
                <h3>Voice-to-text &amp; emoji picker</h3>
                <p>
                  Dictate messages hands-free or browse searchable emojis and quick reactions.
                </p>
              </article>

              <!-- Tile 4 (4 cols - Periwinkle Bento) -->
              <article class="landing-bento-card col-span-4 is-periwinkle-card">
                <div class="bento-top">
                  <div class="bento-asset-frame is-periwinkle">
                    <img src="./assets/folder.png" alt="" class="bento-asset-img" />
                  </div>
                </div>
                <h3>Images, docs &amp; readable code</h3>
                <p>
                  Share compressed photos with fullscreen previews, attach PDF or text files, and read links and inline code clearly.
                </p>
              </article>

              <!-- Tile 5 (4 cols - Rose Bento) -->
              <article class="landing-bento-card col-span-4 is-rose-card">
                <div class="bento-top">
                  <div class="bento-asset-frame is-rose">
                    <img src="./assets/notification.png" alt="" class="bento-asset-img" />
                  </div>
                </div>
                <h3>Verified access &amp; theme switching</h3>
                <p>
                  Signed sessions with email verification alongside comfortable Light and Midnight Arcade themes.
                </p>
              </article>

              <!-- Tile 6 (Full-width 12 cols Horizontal Split Bento) -->
              <article class="landing-bento-card col-span-12 is-horizontal-card">
                <div class="bento-horiz-copy">
                  <div class="bento-top">
                    <div class="bento-asset-frame is-mint">
                      <img src="./assets/save.png" alt="" class="bento-asset-img" />
                    </div>
                  </div>
                  <h3>In-chat search, pinned messages, forwarding &amp; bookmarks</h3>
                  <p>
                    Filter conversations by text, sender, media, links, or date. Quote-reply, edit messages, forward across rooms, pin announcements, and save important notes.
                  </p>
                </div>

                <div class="bento-horiz-specimen" aria-hidden="true">
                  <div class="specimen-filter-row">
                    <span class="specimen-pill is-active">${icon('search')} All</span>
                    <span class="specimen-pill">From Sherlin</span>
                    <span class="specimen-pill">Pinned</span>
                    <span class="specimen-pill">Media</span>
                  </div>
                  <div class="specimen-pin-card">
                    <div class="specimen-pin-head">
                      <span class="specimen-pin-tag">${icon('pin')} Pinned Announcement</span>
                      <span>Saved</span>
                    </div>
                    <p class="specimen-pin-text">Sprint launch checklist &amp; Figma tokens updated for final review.</p>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>
      </main>

      <footer class="landing-footer">
        <div class="landing-container landing-footer-inner">
          <div class="landing-footer-brand">
            <span class="landing-logo-badge is-footer">
              <img src="./assets/logo_.png" alt="" class="landing-footer-logo" />
            </span>
            <div>
              <div class="landing-footer-name">Candy Chat</div>
              <p class="landing-footer-note">Messaging workspace for friends, groups, and community rooms.</p>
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

  const openJoinTemp = () => {
    toggleMobileMenu(false);
    onOpenJoinTemp?.();
  };
  root.querySelector('#landing-temp-nav')?.addEventListener('click', openJoinTemp);
  root.querySelector('#landing-mobile-temp-btn')?.addEventListener('click', openJoinTemp);
  root.querySelector('#landing-hero-join-temp')?.addEventListener('click', openJoinTemp);
}
