import { state } from './state.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui.js';

export function renderLandingView(root, { onOpenLogin, onOpenSignup, onOpenWorkspace }) {
  if (!root) return;
  const loggedIn = Boolean(state.isAuthenticated);

  root.innerHTML = `
    <div class="landing-page">
      <header class="landing-nav">
        <div class="landing-container landing-nav-inner">
          <div class="landing-brand">
            <img src="./assets/logo_.png" alt="Candy Chat logo" class="landing-logo" />
            <span class="landing-wordmark">Candy Chat</span>
          </div>

          <nav class="landing-nav-actions" aria-label="Landing navigation">
            <a href="#features" class="landing-nav-link" id="landing-features-link">Features</a>
            ${loggedIn ? `
              <button type="button" class="btn btn-primary" id="landing-open-app-nav" style="min-height:42px;">
                <span>Open Chats</span>
                ${icon('arrowRight')}
              </button>
            ` : `
              <button type="button" class="btn btn-secondary" id="landing-signin-nav" style="min-height:42px;">Sign In</button>
              <button type="button" class="btn btn-primary" id="landing-signup-nav" style="min-height:42px;">Get Started</button>
            `}
          </nav>
        </div>
      </header>

      <main>
        <section class="landing-hero">
          <div class="landing-container landing-hero-grid">
            <div>
              <span class="landing-eyebrow">
                ${icon('sparkles')}
                <span>Blue Slate &amp; Sage • Real-Time Messaging + Gemini AI</span>
              </span>
              <h1 class="landing-hero-title">
                Calm, fast conversations for friends and groups.
              </h1>
              <p class="landing-hero-desc">
                Connect with friends via 1-on-1 chats, private group rooms, voice-to-text input, categorized emojis, and built-in Gemini AI translation, summaries, and smart replies.
              </p>

              <div class="landing-hero-cta">
                ${loggedIn ? `
                  <button type="button" class="btn btn-primary landing-cta-btn" id="landing-hero-open">
                    <span>Open Candy Chat (${escapeHtml(state.myName)})</span>
                    ${icon('arrowRight')}
                  </button>
                ` : `
                  <button type="button" class="btn btn-primary landing-cta-btn" id="landing-hero-signup">
                    <span>Create Free Account</span>
                    ${icon('arrowRight')}
                  </button>
                  <button type="button" class="btn btn-secondary landing-cta-btn" id="landing-hero-signin">
                    <span>Sign In</span>
                  </button>
                `}
              </div>

              <div class="landing-highlights">
                <span class="landing-highlight-item">${icon('checkCircle')} Email OTP Verified</span>
                <span class="landing-highlight-item">${icon('users')} Friend Group Chats</span>
                <span class="landing-highlight-item">${icon('mic')} Voice Input</span>
              </div>
            </div>

            <div class="landing-preview-card" aria-label="Candy Chat workspace preview">
              <div class="landing-preview-header">
                <div style="display:flex;align-items:center;gap:10px;">
                  <div class="avatar avatar-sm avatar-group">${icon('users')}</div>
                  <div>
                    <div style="font-family:var(--font-heading);font-weight:600;color:var(--deep-slate);font-size:14px;">Weekend Trip Group</div>
                    <div style="font-size:11.5px;color:var(--deep-green);">4 members • 3 online</div>
                  </div>
                </div>
                <span class="badge-pill is-sage">${icon('sparkles')} AI Summary</span>
              </div>

              <div class="landing-preview-body">
                <div class="preview-msg is-in">
                  Hey everyone! Should we book the mountain cabin for Friday? 🏔️
                </div>
                <div class="preview-ai-note">
                  ${icon('languages')}
                  <span>Translated from Spanish • Show Original</span>
                </div>
                <div class="preview-msg is-out">
                  Yes! Let's finalize the checklist right after lunch ✨
                </div>
              </div>

              <div class="landing-preview-composer">
                <span class="preview-composer-icons">
                  ${icon('smile')}
                  ${icon('paperclip')}
                </span>
                <span style="flex:1;">Speak or type a message...</span>
                <span class="preview-composer-icons">
                  ${icon('mic')}
                  ${icon('sparkles')}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section class="landing-features" id="features">
          <div class="landing-container">
            <div class="landing-section-head">
              <h2 class="landing-section-title">Everything you need in one workspace</h2>
              <p class="landing-section-sub">
                Designed for clarity on both desktop and mobile screens without clutter.
              </p>
            </div>

            <div class="landing-feature-grid">
              <article class="landing-feature-card">
                <div class="landing-feature-icon">${icon('users')}</div>
                <h3>DMs &amp; Group Chats</h3>
                <p>Add friends by email, create private group chats with selected friends, and see live online status.</p>
              </article>

              <article class="landing-feature-card">
                <div class="landing-feature-icon is-sage">${icon('sparkles')}</div>
                <h3>Gemini AI Tools</h3>
                <p>Translate messages inline, summarize long threads, and draft Friendly, Professional, or Casual smart replies.</p>
              </article>

              <article class="landing-feature-card">
                <div class="landing-feature-icon">${icon('mic')}</div>
                <h3>Voice &amp; Emoji Sharing</h3>
                <p>Dictate messages hands-free with the microphone button or pick from 8 searchable emoji categories.</p>
              </article>

              <article class="landing-feature-card">
                <div class="landing-feature-icon is-sage">${icon('shieldCheck')}</div>
                <h3>Secure by Design</h3>
                <p>Email OTP verification, JWT-authenticated sockets, and conversation-level access checks.</p>
              </article>
            </div>
          </div>
        </section>
      </main>

      <footer class="landing-footer">
        <div class="landing-container landing-footer-inner">
          <span>Candy Chat — Real-Time Messaging &amp; Gemini AI</span>
          <span>Built with HTML5, CSS3, Vanilla JS, Express &amp; Socket.IO</span>
        </div>
      </footer>
    </div>
  `;

  root.querySelector('#landing-features-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    root.querySelector('#features')?.scrollIntoView({ behavior: 'smooth' });
  });

  root.querySelector('#landing-signin-nav')?.addEventListener('click', onOpenLogin);
  root.querySelector('#landing-hero-signin')?.addEventListener('click', onOpenLogin);
  root.querySelector('#landing-signup-nav')?.addEventListener('click', onOpenSignup);
  root.querySelector('#landing-hero-signup')?.addEventListener('click', onOpenSignup);
  root.querySelector('#landing-open-app-nav')?.addEventListener('click', onOpenWorkspace);
  root.querySelector('#landing-hero-open')?.addEventListener('click', onOpenWorkspace);
}
