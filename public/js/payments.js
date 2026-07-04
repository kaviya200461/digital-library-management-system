// Reusable payment modal: pays a fine, membership fee, or e-book purchase via
// Stripe or Razorpay. Loads each SDK lazily only when chosen.
const Payments = (() => {
  let config = null;
  let stripe = null;
  let elements = null;

  async function loadConfig() {
    if (!config) config = await API.get('/api/config');
    return config;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function buildModal() {
    const modal = document.createElement('div');
    modal.id = 'payment-modal';
    modal.style.cssText = `
      position:fixed; inset:0; background:rgba(27,42,74,0.55); z-index:1000;
      display:flex; align-items:center; justify-content:center; padding:16px;`;
    modal.innerHTML = `
      <div class="card" style="max-width:420px; width:100%; background:#fff;">
        <div class="flex-between mb-16">
          <h3 style="margin:0;">Complete payment</h3>
          <button id="pm-close" class="btn-sm btn-outline">✕</button>
        </div>
        <div id="pm-body"><p class="text-muted">Loading payment options…</p></div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector('#pm-close').addEventListener('click', () => modal.remove());
    return modal;
  }

  // opts: { type: 'fine'|'membership'|'ebook_purchase', amount, reference_id, description, onSuccess }
  async function open(opts) {
    const modal = buildModal();
    const body = modal.querySelector('#pm-body');
    const cfg = await loadConfig();

    if (!cfg.stripeEnabled && !cfg.razorpayEnabled) {
      body.innerHTML = `<div class="alert alert-info">
        No payment gateway is configured yet. Add <code>STRIPE_SECRET_KEY</code> or
        <code>RAZORPAY_KEY_ID</code>/<code>RAZORPAY_KEY_SECRET</code> to your <code>.env</code> file to accept
        real payments. (See the README for setup instructions.)</div>`;
      return;
    }

    body.innerHTML = `
      <p class="text-muted mb-16">${escapeHtml(opts.description || '')} — <strong>${money(opts.amount)}</strong></p>
      <div class="flex gap-8 mb-16">
        ${cfg.stripeEnabled ? '<button id="pm-stripe-tab" class="btn-outline">Pay with card (Stripe)</button>' : ''}
        ${cfg.razorpayEnabled ? '<button id="pm-razorpay-tab" class="btn-outline">Pay with Razorpay</button>' : ''}
      </div>
      <div id="pm-gateway-area"></div>
    `;

    if (cfg.stripeEnabled) {
      body.querySelector('#pm-stripe-tab').addEventListener('click', () => renderStripe(opts, cfg, body));
      if (!cfg.razorpayEnabled) renderStripe(opts, cfg, body);
    }
    if (cfg.razorpayEnabled) {
      body.querySelector('#pm-razorpay-tab').addEventListener('click', () => renderRazorpay(opts, cfg, body));
      if (!cfg.stripeEnabled) renderRazorpay(opts, cfg, body);
    }
  }

  async function renderStripe(opts, cfg, body) {
    const area = body.querySelector('#pm-gateway-area');
    area.innerHTML = `<p class="text-muted">Loading Stripe…</p>`;
    await loadScript('https://js.stripe.com/v3/');
    if (!stripe) stripe = Stripe(cfg.stripePublishableKey);

    const { clientSecret, paymentId } = await API.post('/api/payments/stripe/create-intent', {
      type: opts.type, amount: opts.amount, reference_id: opts.reference_id,
    });

    area.innerHTML = `
      <div id="card-element" class="card" style="padding:14px;"></div>
      <div id="card-errors" class="text-danger mt-8" style="font-size:0.85rem;"></div>
      <button id="pm-pay-btn" class="btn-accent mt-16" style="width:100%;justify-content:center;">
        Pay ${money(opts.amount)}
      </button>
      <p class="text-muted mt-8" style="font-size:0.78rem;">Test card: 4242 4242 4242 4242, any future date/CVC.</p>
    `;
    elements = stripe.elements();
    const card = elements.create('card');
    card.mount('#card-element');

    area.querySelector('#pm-pay-btn').addEventListener('click', async () => {
      const btn = area.querySelector('#pm-pay-btn');
      btn.disabled = true; btn.textContent = 'Processing…';
      const { error, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
        payment_method: { card },
      });
      if (error) {
        area.querySelector('#card-errors').textContent = error.message;
        btn.disabled = false; btn.textContent = `Pay ${money(opts.amount)}`;
        return;
      }
      if (paymentIntent.status === 'succeeded') {
        await API.post('/api/payments/stripe/confirm', { paymentId });
        document.getElementById('payment-modal').remove();
        if (opts.onSuccess) opts.onSuccess();
      }
    });
  }

  async function renderRazorpay(opts, cfg, body) {
    const area = body.querySelector('#pm-gateway-area');
    area.innerHTML = `<p class="text-muted">Loading Razorpay…</p>`;
    await loadScript('https://checkout.razorpay.com/v1/checkout.js');

    const { order, paymentId, key_id } = await API.post('/api/payments/razorpay/create-order', {
      type: opts.type, amount: opts.amount, reference_id: opts.reference_id,
    });

    area.innerHTML = `<button id="pm-rzp-btn" class="btn-accent" style="width:100%;justify-content:center;">
      Pay ${money(opts.amount)} with Razorpay</button>`;

    area.querySelector('#pm-rzp-btn').addEventListener('click', () => {
      const rzp = new Razorpay({
        key: key_id,
        amount: order.amount,
        currency: order.currency,
        order_id: order.id,
        name: 'Digital Library',
        description: opts.description,
        handler: async (response) => {
          await API.post('/api/payments/razorpay/verify', {
            paymentId,
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature,
          });
          document.getElementById('payment-modal').remove();
          if (opts.onSuccess) opts.onSuccess();
        },
        theme: { color: '#1B2A4A' },
      });
      rzp.open();
    });
  }

  return { open };
})();
