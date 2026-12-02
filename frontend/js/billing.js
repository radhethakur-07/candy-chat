import { billingApi } from './api.js';
import { icon } from './icons.js';
import { escapeHtml, openModal, showConfirm, showToast } from './ui.js';

let razorpayScriptPromise = null;

function formatPrice(paise, currency = 'INR') {
  const major = (Number(paise || 0) / 100).toFixed(paise % 100 === 0 ? 0 : 2);
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: paise % 100 === 0 ? 0 : 2
    }).format(Number(paise || 0) / 100);
  } catch {
    return `${currency} ${major}`;
  }
}

function formatDateShort(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function loadRazorpayCheckoutScript() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (razorpayScriptPromise) return razorpayScriptPromise;

  razorpayScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else reject(new Error('Razorpay checkout SDK failed to initialize.'));
    };
    script.onerror = () => {
      razorpayScriptPromise = null;
      reject(new Error('Unable to load Razorpay Checkout. Check your internet connection.'));
    };
    document.head.appendChild(script);
  });
  return razorpayScriptPromise;
}

export async function openBillingModal({ onUpdated } = {}) {
  const card = openModal({
    title: 'Conversa AI — Plan & Credits',
    iconName: 'creditCard',
    size: 'lg',
    bodyHtml: `
      <div class="conversa-billing-loading">
        <div class="loading-spinner"></div>
        <p style="font-size:13px;color:var(--text-secondary);">Loading subscription details...</p>
      </div>
    `
  });

  if (!card) return;

  async function refreshView() {
    try {
      const data = await billingApi.getPlans();
      const sub = data.subscription || {};
      const plans = data.plans || [];
      const payments = data.payments || [];
      const isPremium = sub.role === 'premium' && sub.status === 'active';
      const creditsPct = sub.creditsTotal > 0
        ? Math.min(100, Math.max(0, Math.round((sub.creditsRemaining / sub.creditsTotal) * 100)))
        : 0;
      const counters = sub.usageCounters || {};
      const costs = sub.creditCosts || {};

      const body = card.querySelector('.modal-body');
      if (!body) return;

      body.innerHTML = `
        <div class="conversa-billing-wrap">
          <div class="billing-summary-card">
            <div class="billing-summary-top">
              <div>
                <div class="billing-kicker">Current Entitlement</div>
                <div class="billing-plan-title">
                  <span>${escapeHtml(isPremium ? 'Conversa Pro (Monthly)' : 'Starter Plan')}</span>
                  <span class="badge-pill ${isPremium ? 'is-sage' : 'is-blue'}">
                    ${escapeHtml(sub.cancelAtPeriodEnd ? 'Cancels at period end' : (sub.status || 'active'))}
                  </span>
                </div>
              </div>
              <div class="billing-credit-readout">
                <strong>${Number(sub.creditsRemaining ?? 0)}</strong>
                <span>/ ${Number(sub.creditsTotal ?? 0)} credits left</span>
              </div>
            </div>

            <div class="billing-progress-track" aria-hidden="true">
              <div class="billing-progress-fill" style="width:${creditsPct}%;"></div>
            </div>

            <div class="billing-meta-grid">
              <div class="billing-meta-chip">
                <span>AI Requests</span>
                <strong>${Number(counters.requests || 0)}</strong>
              </div>
              <div class="billing-meta-chip">
                <span>Images Generated</span>
                <strong>${Number(counters.imagesGenerated || 0)}</strong>
              </div>
              <div class="billing-meta-chip">
                <span>Docs Analyzed</span>
                <strong>${Number(counters.documentsAnalyzed || 0)}</strong>
              </div>
              <div class="billing-meta-chip">
                <span>Web Searches</span>
                <strong>${Number(counters.webSearches || 0)}</strong>
              </div>
            </div>

            <div class="billing-cost-line">
              Credit rates: Chat/Code/Writing ${costs.general_chat ?? 1} · Vision/Docs/Search ${costs.document_analysis ?? 2} · Image Gen ${costs.image_generation ?? 5}
              ${sub.currentPeriodEnd ? ` · Period ends ${escapeHtml(formatDateShort(sub.currentPeriodEnd))}` : ''}
            </div>
          </div>

          <div class="billing-plans-grid">
            ${plans.map((plan) => {
              const isCurrent = sub.planId === plan.id && (plan.id === 'free' || isPremium);
              const isPro = plan.id === 'pro_monthly';
              return `
                <div class="billing-plan-card ${isPro ? 'is-featured' : ''}">
                  <div class="billing-plan-head">
                    <h4>${escapeHtml(plan.name)}</h4>
                    <div class="billing-price">
                      ${plan.pricePaise > 0
                        ? `${escapeHtml(formatPrice(plan.pricePaise, plan.currency))}<span>/${plan.intervalDays}d</span>`
                        : 'Free'}
                    </div>
                  </div>
                  <p class="billing-plan-desc">${escapeHtml(plan.description)}</p>
                  <ul class="billing-feature-list">
                    ${(plan.features || []).map((f) => `<li>${icon('check')} <span>${escapeHtml(f)}</span></li>`).join('')}
                  </ul>
                  <div class="billing-plan-action">
                    ${isPro ? `
                      ${isPremium && !sub.cancelAtPeriodEnd ? `
                        <button type="button" class="btn btn-secondary" id="billing-cancel-btn" style="width:100%;">
                          Cancel Renewal
                        </button>
                      ` : `
                        <button
                          type="button"
                          class="btn btn-primary"
                          id="billing-upgrade-btn"
                          style="width:100%;"
                          ${!data.razorpayConfigured ? 'disabled title="Configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on backend"' : ''}
                        >
                          ${icon('creditCard')} ${isPremium ? 'Renew / Top-up Pro' : 'Upgrade with Razorpay'}
                        </button>
                      `}
                    ` : `
                      <span class="badge-pill ${isCurrent ? 'is-sage' : ''}">${isCurrent ? 'Active Base Tier' : 'Included'}</span>
                    `}
                  </div>
                </div>
              `;
            }).join('')}
          </div>

          ${!data.razorpayConfigured ? `
            <div class="inline-info-banner">
              ${icon('info')}
              <span>Razorpay keys are not configured on the server yet. Add <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>, and <code>RAZORPAY_WEBHOOK_SECRET</code> to <code>backend/.env</code> to enable live checkout.</span>
            </div>
          ` : ''}

          <div class="billing-history-section">
            <h4 class="billing-section-title">Payment History</h4>
            ${payments.length === 0 ? `
              <p style="font-size:13px;color:var(--text-secondary);">No payments recorded yet.</p>
            ` : `
              <div class="billing-history-table-wrap">
                <table class="billing-history-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Plan</th>
                      <th>Amount</th>
                      <th>Status</th>
                      <th>Payment ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${payments.map((p) => `
                      <tr>
                        <td>${escapeHtml(formatDateShort(p.createdAt))}</td>
                        <td>${escapeHtml(p.planId)}</td>
                        <td>${escapeHtml(formatPrice(p.amountPaise, p.currency))}</td>
                        <td><span class="badge-pill ${p.status === 'captured' ? 'is-sage' : p.status === 'failed' ? 'is-danger' : ''}">${escapeHtml(p.status)}</span></td>
                        <td style="font-family:monospace;font-size:11.5px;">${escapeHtml(p.razorpayPaymentId || p.razorpayOrderId || '—')}</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>
        </div>
      `;

      body.querySelector('#billing-upgrade-btn')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const order = await billingApi.createOrder('pro_monthly');
          const Razorpay = await loadRazorpayCheckoutScript();
          const rzp = new Razorpay({
            key: order.razorpayKeyId,
            amount: order.amountPaise,
            currency: order.currency,
            name: 'Candy Chat — Conversa AI',
            description: order.plan?.name || 'Conversa Pro Monthly',
            order_id: order.orderId,
            prefill: order.prefill || {},
            theme: { color: '#587B96' },
            handler: async (response) => {
              try {
                const verified = await billingApi.verifyPayment({
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature
                });
                showToast('Payment verified! Conversa Pro is now active.', 'success');
                onUpdated?.(verified.subscription);
                await refreshView();
              } catch (verErr) {
                showToast(verErr.message || 'Payment verification failed.', 'error');
                await refreshView();
              }
            },
            modal: {
              ondismiss: () => {
                btn.disabled = false;
              }
            }
          });
          rzp.on('payment.failed', async (failEvt) => {
            try {
              await billingApi.failPayment({
                razorpay_order_id: order.orderId,
                reason: failEvt?.error?.description || 'Checkout payment failed'
              });
            } catch {
              // Non-blocking
            }
            showToast(failEvt?.error?.description || 'Payment failed.', 'error');
            btn.disabled = false;
            await refreshView();
          });
          rzp.open();
        } catch (err) {
          showToast(err.message || 'Unable to start Razorpay checkout.', 'error');
          btn.disabled = false;
        }
      });

      body.querySelector('#billing-cancel-btn')?.addEventListener('click', async () => {
        const confirmed = await showConfirm({
          title: 'Cancel Conversa Pro Renewal',
          message: 'Your subscription will remain active until the end of the current billing cycle and will not renew automatically.',
          confirmLabel: 'Cancel Renewal',
          danger: true
        });
        if (!confirmed) return;
        try {
          const res = await billingApi.cancelSubscription(false);
          showToast('Subscription renewal cancelled cleanly.', 'info');
          onUpdated?.(res.subscription);
          await openBillingModal({ onUpdated });
        } catch (err) {
          showToast(err.message || 'Unable to cancel subscription.', 'error');
        }
      });
    } catch (err) {
      const body = card.querySelector('.modal-body');
      if (body) {
        body.innerHTML = `<p style="color:var(--danger-text);">${escapeHtml(err.message || 'Failed to load billing plans.')}</p>`;
      }
    }
  }

  await refreshView();
}
