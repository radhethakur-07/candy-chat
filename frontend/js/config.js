export const STORAGE_KEYS = {
  TOKEN: 'candy_token',
  EMAIL: 'candy_email',
  USER_ID: 'candy_userId',
  USER_NAME: 'candy_userName',
  USER_PIC: 'candy_userPic',
  RECENT_EMOJIS: 'candy_recent_emojis',
  BACKEND_URL: 'candy_backend_url',
  THEME: 'candy_theme'
};

export const AI_LANGUAGES = [
  { name: 'English', native: 'English' },
  { name: 'Hindi', native: 'हिन्दी' },
  { name: 'Spanish', native: 'Español' },
  { name: 'French', native: 'Français' },
  { name: 'German', native: 'Deutsch' },
  { name: 'Japanese', native: '日本語' },
  { name: 'Chinese', native: '中文' },
  { name: 'Arabic', native: 'العربية' },
  { name: 'Portuguese', native: 'Português' },
  { name: 'Bengali', native: 'বাংলা' },
  { name: 'Korean', native: '한국어' },
  { name: 'Tamil', native: 'தமிழ்' }
];

export function getBackendUrl() {
  const runtimeCfg = typeof window !== 'undefined' ? window.__CANDY_CONFIG__ : null;
  if (runtimeCfg?.BACKEND_URL) {
    return runtimeCfg.BACKEND_URL.replace(/\/+$/, '');
  }

  const metaTag = typeof document !== 'undefined'
    ? document.querySelector('meta[name="backend-url"]')
    : null;
  if (metaTag?.content) {
    return metaTag.content.trim().replace(/\/+$/, '');
  }

  const stored = typeof localStorage !== 'undefined'
    ? localStorage.getItem(STORAGE_KEYS.BACKEND_URL)
    : null;
  if (stored) {
    return stored.trim().replace(/\/+$/, '');
  }

  if (typeof window !== 'undefined') {
    const { hostname } = window.location;
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://localhost:5000';
    }
    return window.location.origin;
  }

  return 'http://localhost:5000';
}
