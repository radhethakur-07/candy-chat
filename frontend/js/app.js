import { state, navigateHash } from './state.js';
import { setUnauthorizedHandler } from './api.js';
import { restoreSession, logoutUser, renderAuthView } from './auth.js';
import { mountChatWorkspace, unmountChatWorkspace } from './chat.js';
import { renderLandingView } from './landing.js';
import {
  mountTemporaryRoomView,
  unmountTemporaryRoomView,
  renderJoinByCodePage
} from './temporary-chat.js';
import { showToast, initTheme, toggleTheme, syncThemeToggleButtons } from './ui.js';

const appRoot = document.getElementById('app');
let mountedView = null; // 'landing' | 'auth' | 'chat' | 'temp'
let mountedTempKey = '';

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

function getTemporaryRouteParams() {
  const hash = window.location.hash || '';
  const hashTokenMatch = hash.match(/^#\/temp\/([^/?#]+)/);
  if (hashTokenMatch) {
    return { token: decodeURIComponent(hashTokenMatch[1]), roomId: '', code: '' };
  }
  const hashCodeMatch = hash.match(/^#\/temp-code\/([^/?#]+)/);
  if (hashCodeMatch) {
    return { token: '', roomId: '', code: decodeURIComponent(hashCodeMatch[1]) };
  }
  const hashRoomMatch = hash.match(/^#\/temp-room\/([^/?#]+)/);
  if (hashRoomMatch) {
    return { token: '', roomId: decodeURIComponent(hashRoomMatch[1]), code: '' };
  }
  const path = window.location.pathname || '';
  const pathMatch = path.match(/^\/temp\/([^/?#]+)$/);
  if (pathMatch) {
    return { token: decodeURIComponent(pathMatch[1]), roomId: '', code: '' };
  }
  const pathCodeMatch = path.match(/^\/temp-code\/([^/?#]+)$/);
  if (pathCodeMatch) {
    return { token: '', roomId: '', code: decodeURIComponent(pathCodeMatch[1]) };
  }
  return null;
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
  const tempRoute = getTemporaryRouteParams();

  if (tempRoute) {
    const tempKey = `${tempRoute.token}|${tempRoute.roomId}|${tempRoute.code}|${state.isAuthenticated ? state.myId : 'guest'}`;
    if (mountedView === 'temp' && mountedTempKey === tempKey) return;
    mountedView = 'temp';
    mountedTempKey = tempKey;
    unmountChatWorkspace();
    mountTemporaryRoomView(appRoot, {
      token: tempRoute.token,
      roomId: tempRoute.roomId,
      code: tempRoute.code,
      onExitToWorkspace: () => {
        mountedView = null;
        mountedTempKey = '';
        state.workspaceView = 'temporary';
        state.selectedChat = null;
        if (window.innerWidth < 768) {
          state.mobileTab = 'temp';
          state.mobileChatOpen = false;
        }
        navigateHash('#/chat');
        renderActiveView();
      },
      onExitHome: () => {
        mountedView = null;
        mountedTempKey = '';
        if (window.location.pathname.startsWith('/temp/') || window.location.pathname.startsWith('/temp-code/')) {
          window.history.replaceState(null, '', '/#/');
        } else {
          navigateHash('#/');
        }
        renderActiveView();
      }
    });
    syncThemeToggleButtons();
    return;
  }

  mountedTempKey = '';
  unmountTemporaryRoomView();

  if (hash === '#/join-temp') {
    mountedView = 'join-temp';
    unmountChatWorkspace();
    renderJoinByCodePage(appRoot, {
      onResolved: ({ inviteToken, code }) => {
        if (inviteToken) {
          navigateHash(`#/temp/${encodeURIComponent(inviteToken)}`);
        } else if (code) {
          navigateHash(`#/temp-code/${encodeURIComponent(code)}`);
        }
      },
      onBack: () => {
        if (state.isAuthenticated) {
          state.workspaceView = 'temporary';
          state.selectedChat = null;
          navigateHash('#/chat');
        } else {
          navigateHash('#/');
        }
        renderActiveView();
      }
    });
    syncThemeToggleButtons();
    return;
  }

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
        },
        onOpenJoinTemp: () => {
          navigateHash('#/join-temp');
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
        mountedTempKey = '';
        unmountTemporaryRoomView();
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
      },
      onOpenJoinTemp: () => {
        navigateHash('#/join-temp');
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
