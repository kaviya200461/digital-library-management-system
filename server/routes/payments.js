const express = require('express');
const Stripe = require('stripe');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const db = require('../db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();

const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const razorpay = (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
  ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
  : null;

function recordPayment({ user_id, type, reference_id, amount, gateway, gateway_ref, status }) {
  return db.prepare(`
    INSERT INTO payments (user_id, type, reference_id, amount, gateway, gateway_ref, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(user_id, type, reference_id || null, amount, gateway, gateway_ref || null, status).lastInsertRowid;
}

function getOrCreateStripeCustomer(user) {
  if (user.stripe_customer_id) return user.stripe_customer_id;
  return stripe.customers.create({ email: user.email, name: user.name }).then(customer => {
    db.prepare('UPDATE users SET stripe_customer_id = ? WHERE id = ?').run(customer.id, user.id);
    return customer.id;
  });
}

// --- STRIPE ---------------------------------------------------------------

// Create a PaymentIntent for a fine, membership fee, or e-book purchase.
router.post('/stripe/create-intent', authRequired, async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe is not configured. Set STRIPE_SECRET_KEY in .env' });
  const { type, amount, reference_id } = req.body; // type: fine | membership | ebook_purchase
  if (!['fine', 'membership', 'ebook_purchase'].includes(type)) {
    return res.status(400).json({ error: 'type must be fine, membership, or ebook_purchase' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const customerId = await getOrCreateStripeCustomer(user);

  const paymentId = recordPayment({
    user_id: user.id, type, reference_id, amount, gateway: 'stripe', status: 'pending',
  });

  const intent = await stripe.paymentIntents.create({
    amount: Math.round(Number(amount) * 100),
    currency: 'usd',
    customer: customerId,
    metadata: { paymentId: String(paymentId), type, reference_id: String(reference_id || '') },
    setup_future_usage: 'off_session', // allows saving the card for auto fine deduction later
  });

  db.prepare('UPDATE payments SET gateway_ref = ? WHERE id = ?').run(intent.id, paymentId);
  res.json({ clientSecret: intent.client_secret, paymentId });
});

// Client confirms success here (in addition to/instead of a webhook, so the
// demo works without a public webhook URL). Also finalizes the underlying
// record (marks fine paid / membership paid / ebook purchased).
router.post('/stripe/confirm', authRequired, async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe is not configured' });
  const { paymentId } = req.body;
  const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(paymentId, req.user.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });

  const intent = await stripe.paymentIntents.retrieve(payment.gateway_ref);
  if (intent.status !== 'succeeded') {
    return res.status(400).json({ error: `Payment not completed yet (status: ${intent.status})` });
  }
  finalizePayment(payment);
  res.json({ success: true });
});

// Stripe webhook (for production use with a real public endpoint + signing secret)
router.post('/stripe/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).send('Webhook not configured');
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    return res.status(400).send(`Webhook signature verification failed: ${e.message}`);
  }
  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object;
    const payment = db.prepare('SELECT * FROM payments WHERE gateway_ref = ?').get(intent.id);
    if (payment) finalizePayment(payment);
  }
  res.json({ received: true });
});

// Save a card as the default payment method for future automatic fine deduction
router.post('/stripe/save-method', authRequired, async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Stripe is not configured' });
  const { payment_method_id } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const customerId = await getOrCreateStripeCustomer(user);
  await stripe.paymentMethods.attach(payment_method_id, { customer: customerId });
  await stripe.customers.update(customerId, { invoice_settings: { default_payment_method: payment_method_id } });

  db.prepare('UPDATE saved_payment_methods SET is_default = 0 WHERE user_id = ?').run(user.id);
  db.prepare(
    'INSERT INTO saved_payment_methods (user_id, gateway, payment_method_id, is_default) VALUES (?, ?, ?, 1)'
  ).run(user.id, 'stripe', payment_method_id);

  res.json({ success: true });
});

// --- RAZORPAY --------------------------------------------------------------

router.post('/razorpay/create-order', authRequired, async (req, res) => {
  if (!razorpay) return res.status(503).json({ error: 'Razorpay is not configured. Set RAZORPAY_KEY_ID/SECRET in .env' });
  const { type, amount, reference_id } = req.body;
  const paymentId = recordPayment({
    user_id: req.user.id, type, reference_id, amount, gateway: 'razorpay', status: 'pending',
  });
  const order = await razorpay.orders.create({
    amount: Math.round(Number(amount) * 100),
    currency: 'INR',
    receipt: `payment_${paymentId}`,
    notes: { paymentId: String(paymentId), type },
  });
  db.prepare('UPDATE payments SET gateway_ref = ? WHERE id = ?').run(order.id, paymentId);
  res.json({ order, paymentId, key_id: process.env.RAZORPAY_KEY_ID });
});

router.post('/razorpay/verify', authRequired, (req, res) => {
  if (!razorpay) return res.status(503).json({ error: 'Razorpay is not configured' });
  const { paymentId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  const payment = db.prepare('SELECT * FROM payments WHERE id = ? AND user_id = ?').get(paymentId, req.user.id);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });

  const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  if (expected !== razorpay_signature) {
    db.prepare("UPDATE payments SET status = 'failed' WHERE id = ?").run(paymentId);
    return res.status(400).json({ error: 'Signature verification failed' });
  }
  finalizePayment(payment, razorpay_payment_id);
  res.json({ success: true });
});

// --- shared finalize logic ---------------------------------------------------

function finalizePayment(payment, gatewayRef) {
  db.prepare("UPDATE payments SET status = 'succeeded', gateway_ref = COALESCE(?, gateway_ref) WHERE id = ?")
    .run(gatewayRef || null, payment.id);

  if (payment.type === 'fine') {
    db.prepare('UPDATE loans SET fine_paid = 1 WHERE id = ?').run(payment.reference_id);
  } else if (payment.type === 'membership') {
    db.prepare('UPDATE users SET membership_paid = 1 WHERE id = ?').run(payment.user_id);
  } else if (payment.type === 'ebook_purchase') {
    const already = db.prepare('SELECT id FROM ebook_purchases WHERE user_id = ? AND book_id = ?')
      .get(payment.user_id, payment.reference_id);
    if (!already) {
      db.prepare('INSERT INTO ebook_purchases (user_id, book_id, payment_id) VALUES (?, ?, ?)')
        .run(payment.user_id, payment.reference_id, payment.id);
    }
  }
}

router.get('/my', authRequired, (req, res) => {
  res.json({ payments: db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id) });
});

module.exports = router;
