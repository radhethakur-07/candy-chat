import { STORAGE_KEYS } from './config.js';
import { authApi, revokeCachedProtectedFiles } from './api.js';
import { state, setState, clearSessionStorage, navigateHash } from './state.js';
import { icon } from './icons.js';
import { escapeHtml, showToast } from './ui.js';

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
  revokeCachedProtectedFiles();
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
    conversa: {
      status: null,
      conversations: [],
      activeConversation: null,
      messages: [],
      searchQuery: '',
      pendingAttachments: [],
      loadingList: false,
      loadingMessages: false,
      generating: false,
      streamingText: '',
      streamingIntentLabel: '',
      drawerOpen: false
    },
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

export function renderAuthView(root, onAuthenticated) {
  const mode = state.authMode;
  const isVerify = mode === 'verify';
  const isSignup = mode === 'signup';

  root.innerHTML = `
    <main class="auth-page">
      <div class="auth-shell">
        <div style="display:flex;justify-content:flex-start;">
          <button type="button" class="btn btn-ghost btn-sm" id="auth-back-home-btn" style="padding-left:8px;">
            ${icon('arrowLeft')}
            <span>Back to Home</span>
          </button>
        </div>
        <section class="auth-card" aria-label="Candy Chat Authentication">
          <div class="auth-brand">
            <div class="auth-logo-wrap">
              <img src="./assets/logo_.png" alt="Candy Chat logo" class="auth-logo" />
            </div>
            <h1 class="auth-title">Candy Chat</h1>
            <p class="auth-subtitle">
              ${isVerify
                ? 'Verify your email address to activate your account'
                : isSignup
                  ? 'Create your account to start messaging'
                  : 'Welcome back — sign in to your conversations'}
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
            <form class="auth-form" id="otp-verify-form">
              <div class="auth-banner is-sage">
                ${icon('shieldCheck')}
                <div>
                  Verification code sent to <strong>${escapeHtml(state.authPendingEmail || state.authEmail)}</strong>. Enter the 6-digit OTP below.
                </div>
              </div>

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
              ${isSignup ? `
                <div class="field-group">
                  <label class="field-label" for="auth-name-input">Display Name</label>
                  <div class="input-wrap">
                    <span class="input-icon">${icon('user')}</span>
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
                  <span class="input-icon">${icon('mail')}</span>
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
                  <span class="input-icon">${icon('lock')}</span>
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
                    ${icon(showPassword ? 'eyeOff' : 'eye')}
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

        <div class="auth-trust-strip">
          <span class="auth-trust-item">${icon('shieldCheck')} Email OTP Verified</span>
          <span class="auth-trust-item">${icon('sparkles')} Gemini AI Ready</span>
          <span class="auth-trust-item">${icon('messageSquare')} Real-Time Messaging</span>
        </div>
      </div>
    </main>
  `;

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
      togglePwBtn.innerHTML = icon(showPassword ? 'eyeOff' : 'eye');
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
    if (!email || !password) return;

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
      showToast(error.message || 'Authentication failed.', 'error');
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

    if (otp.length < 6) {
      showToast('Please enter the full 6-digit verification code.', 'error');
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
      showToast(error.message || 'Invalid or expired OTP.', 'error');
      submitBtn.disabled = false;
      submitBtn.innerHTML = `<span>Verify &amp; Continue</span>${icon('arrowRight')}`;
    }
  });
}
