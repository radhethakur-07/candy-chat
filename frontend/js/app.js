import { state, navigateHash } from './state.js';
import { setUnauthorizedHandler } from './api.js';
import { restoreSession, logoutUser, renderAuthView } from './auth.js';
import { mountChatWorkspace, unmountChatWorkspace } from './chat.js';
import { mountConversaWorkspace, unmountConversaWorkspace } from './conversa.js';
import { renderLandingView } from './landing.js';
import { showToast } from './ui.js';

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
      unmountConversaWorkspace();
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
      return;
    }

    if (hash === '#/conversa') {
      if (mountedView === 'conversa') return;
      mountedView = 'conversa';
      unmountChatWorkspace();
      mountConversaWorkspace(appRoot, {
        onBackToChats: () => {
          mountedView = null;
          unmountConversaWorkspace();
          navigateHash('#/chat');
          renderActiveView();
        }
      });
      return;
    }

    if (window.location.hash !== '#/chat') {
      navigateHash('#/chat');
    }
    if (mountedView === 'chat') return;
    mountedView = 'chat';
    unmountConversaWorkspace();
    mountChatWorkspace(appRoot, {
      onLogout: () => {
        mountedView = null;
        unmountChatWorkspace();
        unmountConversaWorkspace();
        logoutUser(false);
        renderActiveView();
      }
    });
    return;
  }

  unmountChatWorkspace();
  unmountConversaWorkspace();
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
    return;
  }

  mountedView = 'auth';
  state.authMode = route;
  renderAuthView(appRoot, () => {
    mountedView = null;
    renderActiveView();
  });
}

async function bootstrap() {
  setupViewportListener();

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
