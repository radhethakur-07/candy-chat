import { state, navigateHash } from './state.js';
import { setUnauthorizedHandler } from './api.js';
import { restoreSession, logoutUser, renderAuthView } from './auth.js';
import { mountChatWorkspace, unmountChatWorkspace } from './chat.js';
import { showToast } from './ui.js';

const appRoot = document.getElementById('app');

function syncVisualViewportHeight() {
  const height = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty('--vvh', `${Math.round(height)}px`);
}

function setupViewportListener() {
  syncVisualViewportHeight();
  window.addEventListener('resize', syncVisualViewportHeight);
  window.visualViewport?.addEventListener('resize', syncVisualViewportHeight);
  window.visualViewport?.addEventListener('scroll', syncVisualViewportHeight);
}

function syncAuthModeFromHash() {
  const hash = window.location.hash || '';
  if (hash === '#/signup') state.authMode = 'signup';
  else if (hash === '#/verify') state.authMode = 'verify';
  else if (hash === '#/login') state.authMode = 'login';
}

function renderActiveView() {
  if (!appRoot) return;
  if (state.isAuthenticated) {
    navigateHash('#/chat');
    mountChatWorkspace(appRoot, {
      onLogout: () => {
        unmountChatWorkspace();
        logoutUser(false);
        renderActiveView();
      }
    });
  } else {
    unmountChatWorkspace();
    syncAuthModeFromHash();
    renderAuthView(appRoot, () => renderActiveView());
  }
}

async function bootstrap() {
  setupViewportListener();

  setUnauthorizedHandler((msg) => {
    if (!state.isAuthenticated) return;
    unmountChatWorkspace();
    logoutUser(true);
    showToast(msg || 'Session expired. Please sign in again.', 'error');
    renderActiveView();
  });

  window.addEventListener('hashchange', () => {
    if (!state.isAuthenticated) {
      syncAuthModeFromHash();
      renderAuthView(appRoot, () => renderActiveView());
    }
  });

  if (state.token && state.myEmail) {
    await restoreSession();
  }

  renderActiveView();
}

bootstrap();
