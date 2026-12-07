import { STORAGE_KEYS } from './config.js';
import { authApi } from './api.js';
import { state, setState, clearSessionStorage, navigateHash } from './state.js';
import { icon } from './icons.js';
import { escapeHtml, showToast, syncThemeToggleButtons } from './ui.js';

let countdownTimer = null;
let showPassword = false;

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startCountdown(onTick) {
  stopCountdown();
  state.authCountdown = 50;
  countdownTimer = setInterval(() => {
    state.authCountdown = Math.max(0, state.authCountdown - 1);
    onTick(state.authCountdown);
    if (state.authCountdown <= 0) {
      stopCountdown();
    }
  }, 1000);
}

export async function restoreSession() {
  if (!state.token || !state.myEmail) {
    return false;
  }
  try {
    const res = await authApi.getMe();
    if (res?.user) {
      localStorage.setItem(STORAGE_KEYS.USER_ID, res.user.id || '');
      localStorage.setItem(STORAGE_KEYS.EMAIL, res.user.email || state.myEmail);
      localStorage.setItem(STORAGE_KEYS.USER_NAME, res.user.name || state.myName);
      if (res.user.avatar) {
        localStorage.setItem(STORAGE_KEYS.USER_PIC, res.user.avatar);
      } else {
        localStorage.removeItem(STORAGE_KEYS.USER_PIC);
      }
      setState({
        isAuthenticated: true,
        myId: res.user.id || '',
        myEmail: res.user.email || state.myEmail,
        myName: res.user.name || 'Agent',
        myProfilePic: res.user.avatar || ''
      }, 'auth-restored');
      return true;
    }
  } catch {
    clearSessionStorage();
    setState({
      isAuthenticated: false,
      token: '',
      myId: '',
      myEmail: ''
    }, 'auth-cleared');
  }
  return false;
}

export function logoutUser(silent = false) {
  stopCountdown();
  clearSessionStorage();
  setState({
    isAuthenticated: false,
    token: '',
    authMode: 'login',
    myId: '',
    myEmail: '',
    myName: 'Agent',
    myProfilePic: '',
    friends: [],
    friendRequests: [],
    groups: [],
    onlineUserIds: [],
    selectedChat: null,
    messagesByRoom: {},
    lastMessageByRoom: {},
    unreadByRoom: {},
    translationsByMsgId: {},
    smartRepliesByRoom: {},
    smartRepliesOpen: false,
    selectedFile: null,
    emojiPickerOpen: false,
    replyingTo: null,
    editingMessage: null,
    searchOpen: false,
    searchQueryInChat: '',
    searchFilter: 'all',
    searchDateFrom: '',
    searchDateTo: '',
    searchResults: null,
    searchLoading: false,
    highlightedMsgId: null,
    openReactionPickerMsgId: null,
    mobileChatOpen: false,
    mobileTab: 'chats',
    socketConnected: false
  }, 'logout');
  navigateHash('#/login');
  if (!silent) {
    showToast('You have been logged out.', 'info');
  }
}

function setInlineFeedback(root, message = '', type = 'error') {
  const host = root?.querySelector('#auth-inline-feedback');
  if (!host) return;
  if (!message) {
    host.innerHTML = '';
    return;
  }
  const cls = type === 'success' ? 'is-sage' : 'is-error';
  host.innerHTML = `
    <div class="auth-banner ${cls}" role="alert">
      ${icon(type === 'success' ? 'shieldCheck' : 'info')}
      <div>${escapeHtml(message)}</div>
    </div>
  `;
}

function renderAuthIcon(fileName, extraClass = '') {
  const cls = extraClass ? `auth-field-icon ${extraClass}` : 'auth-field-icon';
  return `<img src="./assets/${fileName}" alt="" class="${cls}" decoding="sync" aria-hidden="true" />`;
}

export function renderAuthView(root, onAuthenticated) {
  showPassword = false;
  const mode = state.authMode;
  const isVerify = mode === 'verify';
  const isSignup = mode === 'signup';

  root.innerHTML = `
    <main class="auth-page">
      <div class="auth-split">
        <aside class="auth-editorial" aria-hidden="true">
          <div class="auth-editorial-inner">
            <div class="auth-bento-tile auth-bento-hero">
              <div class="auth-editorial-top">
                <div class="auth-ed-brand">
                  <img src="./assets/logo_.png" alt="Candy Chat" width="30" height="30" decoding="sync" class="auth-ed-logo" />
                  <span>Candy Chat</span>
                </div>
              </div>

              <div class="auth-ed-copy">
                <h2 class="auth-ed-title">Talk <span class="font-editorial">naturally</span> across languages.</h2>
                <p class="auth-ed-desc">
                  Direct messages and private groups with inline translation, conversation summaries, and quick smart replies.
                </p>
              </div>
            </div>

            <div class="auth-ed-preview">
              <div class="auth-ed-msg is-in">
                <div class="auth-ed-author">Hariom • Design</div>
                <div class="auth-ed-bubble">On se retrouve à 15h pour finaliser le prototype ?</div>
                <div class="auth-ed-translation">
                  <span>${icon('languages')} French → English</span>
                  <p>Shall we meet at 3 PM to finalize the prototype?</p>
                </div>
              </div>
              <div class="auth-ed-msg is-out">
                <div class="auth-ed-bubble">Works for me — sending the deck notes now.</div>
                <div class="auth-ed-meta">Delivered • 14:42</div>
              </div>
            </div>

            <div class="auth-bento-mini-grid">
              <div class="auth-bento-mini">
                <span class="auth-mini-icon">${icon('messageSquare')}</span>
                <strong>Instant Messaging</strong>
                <span>Online status, typing indicators, and read receipts.</span>
              </div>
              <div class="auth-bento-mini">
                <span class="auth-mini-icon">${icon('shieldCheck')}</span>
                <strong>Verified Accounts</strong>
                <span>Email verification with private group member controls.</span>
              </div>
            </div>
          </div>
        </aside>

        <section class="auth-form-pane">
          <div class="auth-shell">
            <div class="auth-top-bar">
              <button type="button" class="btn btn-ghost btn-sm auth-back-btn" id="auth-back-home-btn">
                ${icon('arrowLeft')}
                <span>Back to Home</span>
              </button>
              <button
                type="button"
                class="icon-btn theme-toggle-btn"
                data-theme-toggle
                title="Toggle dark/light theme"
                aria-label="Toggle color theme"
              ></button>
            </div>

            <section class="auth-card" aria-label="Candy Chat Authentication">
              <div class="auth-brand">
                <div class="auth-logo-wrap">
                  <img src="./assets/logo_.png" alt="Candy Chat logo" width="34" height="34" decoding="sync" class="auth-logo" />
                </div>
                <h1 class="auth-title">
                  ${isVerify
                    ? 'Verify your email'
                    : isSignup
                      ? 'Create your account'
                      : 'Sign in to Candy Chat'}
                </h1>
                <p class="auth-subtitle">
                  ${isVerify
                    ? 'Enter the 6-digit verification code we sent to activate your workspace.'
                    : isSignup
                      ? 'Set up your profile with email verification.'
                      : 'Welcome back — pick up your conversations right where you left off.'}
                </p>
              </div>

              ${!isVerify ? `
                <div class="auth-tabs" role="tablist" aria-label="Authentication mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${!isSignup}"
                    class="auth-tab ${!isSignup ? 'is-active' : ''}"
                    data-auth-tab="login"
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${isSignup}"
                    class="auth-tab ${isSignup ? 'is-active' : ''}"
                    data-auth-tab="signup"
                  >
                    Create Account
                  </button>
                </div>
              ` : ''}

              ${isVerify ? `
                <form class="auth-form" id="otp-verify-form" novalidate>
                  <div class="auth-banner is-sage">
                    ${icon('shieldCheck')}
                    <div>
                      Verification code sent to <strong>${escapeHtml(state.authPendingEmail || state.authEmail)}</strong>. Enter the 6-digit OTP below.
                    </div>
                  </div>

                  <div id="auth-inline-feedback" aria-live="polite"></div>

                  <div class="field-group">
                    <label class="field-label" for="auth-otp-input">6-Digit Verification Code</label>
                    <input
                      id="auth-otp-input"
                      type="text"
                      inputmode="numeric"
                      autocomplete="one-time-code"
                      maxlength="6"
                      required
                      class="text-input otp-input"
                      placeholder="000000"
                    />
                  </div>

                  <button type="submit" class="btn btn-primary auth-submit" id="auth-submit-btn">
                    <span>Verify &amp; Continue</span>
                    ${icon('arrowRight')}
                  </button>

                  <p class="auth-footer-note">
                    Entered the wrong email?
                    <button type="button" class="auth-link-btn" data-auth-tab="signup">Back to Sign Up</button>
                  </p>
                </form>
              ` : `
                <form class="auth-form" id="auth-credentials-form">
                  <div id="auth-inline-feedback" aria-live="polite"></div>

                  ${isSignup ? `
                    <div class="field-group">
                      <label class="field-label" for="auth-name-input">Display Name</label>
                      <div class="input-wrap">
                        <span class="input-icon">${renderAuthIcon('username.png')}</span>
                        <input
                          id="auth-name-input"
                          type="text"
                          maxlength="50"
                          class="text-input has-left-icon"
                          placeholder="How friends see you (optional)"
                        />
                      </div>
                    </div>
                  ` : ''}

                  <div class="field-group">
                    <label class="field-label" for="auth-email-input">Email Address</label>
                    <div class="input-wrap">
                      <span class="input-icon">${renderAuthIcon('email.png')}</span>
                      <input
                        id="auth-email-input"
                        type="email"
                        required
                        autocomplete="email"
                        class="text-input has-left-icon"
                        placeholder="you@example.com"
                        value="${escapeHtml(state.authEmail)}"
                      />
                    </div>
                  </div>

                  <div class="field-group">
                    <label class="field-label" for="auth-password-input">Password</label>
                    <div class="input-wrap">
                      <span class="input-icon">${renderAuthIcon('password.png')}</span>
                      <input
                        id="auth-password-input"
                        type="${showPassword ? 'text' : 'password'}"
                        required
                        minlength="${isSignup ? 6 : 1}"
                        autocomplete="${isSignup ? 'new-password' : 'current-password'}"
                        class="text-input has-left-icon has-right-btn"
                        placeholder="${isSignup ? 'Minimum 6 characters' : 'Enter your password'}"
                      />
                      <button
                        type="button"
                        class="input-end-btn"
                        id="toggle-password-btn"
                        aria-label="${showPassword ? 'Hide password' : 'Show password'}"
                      >
                        ${renderAuthIcon(showPassword ? 'view.png' : 'hide.png', 'is-mono')}
                      </button>
                    </div>
                  </div>

                  <button type="submit" class="btn btn-primary auth-submit" id="auth-submit-btn">
                    <span>${isSignup ? 'Send Verification Code' : 'Sign In to Candy Chat'}</span>
                    ${icon('arrowRight')}
                  </button>

                  <p class="auth-footer-note">
                    ${isSignup ? 'Already have an account?' : 'New to Candy Chat?'}
                    <button
                      type="button"
                      class="auth-link-btn"
                      data-auth-tab="${isSignup ? 'login' : 'signup'}"
                    >
                      ${isSignup ? 'Sign In' : 'Create Account'}
                    </button>
                  </p>
                </form>
              `}
            </section>
          </div>
        </section>
      </div>
    </main>
  `;

  syncThemeToggleButtons();

  root.querySelector('#auth-back-home-btn')?.addEventListener('click', () => {
    navigateHash('#/');
  });

  root.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.getAttribute('data-auth-tab');
      const emailEl = root.querySelector('#auth-email-input');
      if (emailEl) state.authEmail = emailEl.value.trim();
      state.authMode = nextMode;
      navigateHash(nextMode === 'signup' ? '#/signup' : '#/login');
      renderAuthView(root, onAuthenticated);
    });
  });

  const togglePwBtn = root.querySelector('#toggle-password-btn');
  togglePwBtn?.addEventListener('click', () => {
    showPassword = !showPassword;
    const pwInput = root.querySelector('#auth-password-input');
    if (pwInput) {
      pwInput.type = showPassword ? 'text' : 'password';
      const toggleFile = showPassword ? 'view.png' : 'hide.png';
      const toggleImg = togglePwBtn.querySelector('img');
      if (toggleImg) {
        toggleImg.src = `./assets/${toggleFile}`;
      } else {
        togglePwBtn.innerHTML = renderAuthIcon(toggleFile, 'is-mono');
      }
      togglePwBtn.setAttribute('aria-label', showPassword ? 'Hide password' : 'Show password');
    }
  });

  const credentialsForm = root.querySelector('#auth-credentials-form');
  credentialsForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const emailInput = root.querySelector('#auth-email-input');
    const passwordInput = root.querySelector('#auth-password-input');
    const nameInput = root.querySelector('#auth-name-input');
    const submitBtn = root.querySelector('#auth-submit-btn');

    const email = emailInput?.value.trim().toLowerCase() || '';
    const password = passwordInput?.value || '';
    const name = nameInput?.value.trim() || '';
    setInlineFeedback(root, '');
    if (!email || !password) {
      setInlineFeedback(root, 'Please enter both your email address and password.');
      return;
    }

    state.authEmail = email;
    submitBtn.disabled = true;

    const updateBtnCountdown = (sec) => {
      if (!submitBtn) return;
      const label = sec > 0 && sec < 49
        ? `Waking up server... (${sec}s)`
        : 'Connecting...';
      submitBtn.innerHTML = `<span class="spinner spinner-sm"></span><span>${label}</span>`;
    };

    updateBtnCountdown(50);
    startCountdown(updateBtnCountdown);

    try {
      if (isSignup) {
        const res = await authApi.signup(email, password, name);
        stopCountdown();
        state.authPendingEmail = email;
        state.authMode = 'verify';
        navigateHash('#/verify');
        showToast(res?.message || 'OTP sent to your email.', 'success');
        renderAuthView(root, onAuthenticated);
      } else {
        const res = await authApi.login(email, password);
        stopCountdown();
        localStorage.setItem(STORAGE_KEYS.TOKEN, res.token);
        localStorage.setItem(STORAGE_KEYS.EMAIL, res.user?.email || email);
        if (res.user?._id) localStorage.setItem(STORAGE_KEYS.USER_ID, res.user._id);
        if (res.user?.name) localStorage.setItem(STORAGE_KEYS.USER_NAME, res.user.name);
        if (res.user?.avatar) localStorage.setItem(STORAGE_KEYS.USER_PIC, res.user.avatar);

        setState({
          token: res.token,
          isAuthenticated: true,
          myId: res.user?._id || '',
          myEmail: res.user?.email || email,
          myName: res.user?.name || 'Agent',
          myProfilePic: res.user?.avatar || ''
        }, 'login-success');

        showToast('Signed in successfully. Welcome to Candy Chat!', 'success');
        navigateHash('#/chat');
        onAuthenticated();
      }
    } catch (error) {
      stopCountdown();
      const errMsg = error.message || 'Authentication failed.';
      setInlineFeedback(root, errMsg);
      showToast(errMsg, 'error');
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<span>${isSignup ? 'Send Verification Code' : 'Sign In to Candy Chat'}</span>${icon('arrowRight')}`;
    }
  });

  const otpForm = root.querySelector('#otp-verify-form');
  otpForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const otpInput = root.querySelector('#auth-otp-input');
    const submitBtn = root.querySelector('#auth-submit-btn');
    const otp = (otpInput?.value || '').replace(/\s+/g, '');
    const email = state.authPendingEmail || state.authEmail;
    setInlineFeedback(root, '');

    if (otp.length < 6) {
      const msg = 'Please enter the full 6-digit verification code.';
      setInlineFeedback(root, msg);
      showToast(msg, 'error');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner spinner-sm"></span><span>Verifying...</span>';

    try {
      const res = await authApi.verifyOtp(email, otp);
      showToast(res?.message || 'Account verified! You can now sign in.', 'success');
      state.authEmail = email;
      state.authMode = 'login';
      navigateHash('#/login');
      renderAuthView(root, onAuthenticated);
    } catch (error) {
      const msg = error.message || 'Invalid or expired OTP.';
      setInlineFeedback(root, msg);
      showToast(msg, 'error');
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<span>Verify &amp; Continue</span>${icon('arrowRight')}`;
    }
  });
}
