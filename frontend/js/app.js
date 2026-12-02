import { state, navigateHash } from './state.js';
import { setUnauthorizedHandler } from './api.js';
import { restoreSession, logoutUser, renderAuthView } from './auth.js';
import { mountChatWorkspace, unmountChatWorkspace } from './chat.js';
import { renderLandingView } from './landing.js';
import { showToast, initTheme, toggleTheme, syncThemeToggleButtons } from './ui.js';

const appRoot = document.getElementById('app');
let mountedView = null; // 'landing' | 'auth' | 'chat'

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

function getAuthRouteFromHash() {
  const hash = window.location.hash || '';
  if (hash === '#/signup') return 'signup';
  if (hash === '#/verify') return 'verify';
  if (hash === '#/login') return 'login';
  return 'landing';
}

function renderActiveView() {
  if (!appRoot) return;
  const hash = window.location.hash || '';

  if (state.isAuthenticated) {
    if (hash === '#/home') {
      if (mountedView === 'landing') return;
      mountedView = 'landing';
      unmountChatWorkspace();
      renderLandingView(appRoot, {
        onOpenLogin: () => {
          navigateHash('#/chat');
          renderActiveView();
        },
        onOpenSignup: () => {
          navigateHash('#/chat');
          renderActiveView();
        },
        onOpenWorkspace: () => {
          navigateHash('#/chat');
          renderActiveView();
        }
      });
      syncThemeToggleButtons();
      return;
    }

    if (window.location.hash !== '#/chat') {
      navigateHash('#/chat');
    }
    if (mountedView === 'chat') return;
    mountedView = 'chat';
    mountChatWorkspace(appRoot, {
      onLogout: () => {
        mountedView = null;
        unmountChatWorkspace();
        logoutUser(false);
        renderActiveView();
      }
    });
    syncThemeToggleButtons();
    return;
  }

  unmountChatWorkspace();
  const route = getAuthRouteFromHash();
  if (route === 'landing') {
    if (hash && hash !== '#/' && hash !== '#/home') {
      navigateHash('#/');
    }
    mountedView = 'landing';
    renderLandingView(appRoot, {
      onOpenLogin: () => {
        state.authMode = 'login';
        navigateHash('#/login');
        renderActiveView();
      },
      onOpenSignup: () => {
        state.authMode = 'signup';
        navigateHash('#/signup');
        renderActiveView();
      },
      onOpenWorkspace: () => {
        navigateHash('#/chat');
        renderActiveView();
      }
    });
    syncThemeToggleButtons();
    return;
  }

  mountedView = 'auth';
  state.authMode = route;
  renderAuthView(appRoot, () => {
    mountedView = null;
    renderActiveView();
  });
  syncThemeToggleButtons();
}

async function bootstrap() {
  initTheme();
  setupViewportListener();

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-theme-toggle]')) {
      toggleTheme();
    }
  });

  setUnauthorizedHandler((msg) => {
    if (!state.isAuthenticated) return;
    mountedView = null;
    unmountChatWorkspace();
    logoutUser(true);
    showToast(msg || 'Session expired. Please sign in again.', 'error');
    renderActiveView();
  });

  window.addEventListener('hashchange', () => {
    renderActiveView();
  });

  if (state.token && state.myEmail) {
    await restoreSession();
  }

  renderActiveView();
}

bootstrap();
