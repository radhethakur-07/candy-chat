import { icon } from './icons.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toastEl = document.createElement('div');
  const validType = ['success', 'error', 'info'].includes(type) ? type : 'info';
  const iconName = validType === 'success' ? 'checkCircle' : validType === 'error' ? 'alertCircle' : 'info';

  toastEl.className = `toast is-${validType}`;
  toastEl.innerHTML = `
    <span class="toast-icon">${icon(iconName)}</span>
    <div class="toast-body">${escapeHtml(message)}</div>
    <button type="button" class="toast-close" aria-label="Dismiss notification">${icon('x')}</button>
  `;

  const removeToast = () => {
    if (!toastEl.parentNode) return;
    toastEl.remove();
  };

  toastEl.querySelector('.toast-close')?.addEventListener('click', removeToast);
  container.appendChild(toastEl);

  if (duration > 0) {
    setTimeout(removeToast, duration);
  }
}

let activeModalCleanup = null;

export function closeModal() {
  const modalRoot = document.getElementById('modal-root');
  if (typeof activeModalCleanup === 'function') {
    activeModalCleanup();
    activeModalCleanup = null;
  }
  if (modalRoot) {
    modalRoot.innerHTML = '';
    modalRoot.classList.remove('is-open');
    modalRoot.setAttribute('aria-hidden', 'true');
  }
}

export function openModal({ title, iconName = '', bodyHtml = '', footerHtml = '', size = 'md', onMount }) {
  closeModal();
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return null;

  const sizeClass = size === 'lg' ? 'modal-lg' : '';
  modalRoot.innerHTML = `
    <div class="modal-backdrop" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="modal-card ${sizeClass}">
        <div class="sheet-handle" aria-hidden="true"></div>
        <div class="modal-header">
          <h3 class="modal-title">
            ${iconName ? icon(iconName) : ''}
            <span>${escapeHtml(title)}</span>
          </h3>
          <button type="button" class="icon-btn" data-modal-close aria-label="Close dialog">
            ${icon('x')}
          </button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
      </div>
    </div>
  `;

  modalRoot.classList.add('is-open');
  modalRoot.setAttribute('aria-hidden', 'false');

  const backdrop = modalRoot.querySelector('.modal-backdrop');
  const closeBtn = modalRoot.querySelector('[data-modal-close]');

  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeModal();
  };

  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
  closeBtn?.addEventListener('click', closeModal);
  document.addEventListener('keydown', onKeyDown);

  activeModalCleanup = () => {
    document.removeEventListener('keydown', onKeyDown);
  };

  const cardEl = modalRoot.querySelector('.modal-card');
  if (typeof onMount === 'function' && cardEl) {
    onMount(cardEl, closeModal);
  }
  return cardEl;
}

export function showConfirm({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      closeModal();
      resolve(val);
    };

    const card = openModal({
      title,
      iconName: danger ? 'alertCircle' : 'info',
      bodyHtml: `<p style="color: var(--text-main); line-height: 1.6;">${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="btn btn-secondary" data-confirm-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="btn ${danger ? 'btn-danger-soft' : 'btn-primary'}" data-confirm-ok>${escapeHtml(confirmLabel)}</button>
      `,
      onMount: (el) => {
        el.querySelector('[data-confirm-cancel]')?.addEventListener('click', () => finish(false));
        el.querySelector('[data-confirm-ok]')?.addEventListener('click', () => finish(true));
      }
    });

    if (!card) resolve(false);
  });
}

export function showImageLightbox(src, title = 'Image Preview') {
  openModal({
    title,
    size: 'lg',
    bodyHtml: `
      <div style="display:flex;justify-content:center;align-items:center;background:var(--bg-main);border-radius:var(--radius-md);padding:12px;">
        <img src="${escapeHtml(src)}" alt="${escapeHtml(title)}" style="max-height:70dvh;max-width:100%;object-fit:contain;border-radius:var(--radius-sm);" />
      </div>
    `,
    footerHtml: `
      <a href="${escapeHtml(src)}" download="${escapeHtml(title)}" class="btn btn-secondary">Download</a>
      <button type="button" class="btn btn-primary" data-lightbox-close>Close</button>
    `,
    onMount: (el, close) => {
      el.querySelector('[data-lightbox-close]')?.addEventListener('click', close);
    }
  });
}
