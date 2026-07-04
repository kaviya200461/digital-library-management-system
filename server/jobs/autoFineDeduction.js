const cron = require('node-cron');
const Stripe = require('stripe');
const db = require('../db');
const { sendMail } = require('../utils/email');

const GRACE_PERIOD_DAYS = Number(process.env.GRACE_PERIOD_DAYS || 3);
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

// Automatically charges a member's saved default payment method for overdue
// fines once the grace period has elapsed, provided they have a card on file.
// This fulfils "Charge the saved payment method for overdue fines after a
// grace period."
async function runAutoFineDeduction() {
  if (!stripe) {
    console.log('[auto-fine-deduction] Skipped - Stripe not configured');
    return { charged: 0, skipped: true };
  }

  const overdueUnpaid = db.prepare(`
    SELECT l.*, u.stripe_customer_id, u.email, u.name
    FROM loans l
    JOIN users u ON u.id = l.user_id
    WHERE l.return_date IS NULL AND l.fine_paid = 0
      AND julianday('now') - julianday(l.due_date) > ?
  `).all(GRACE_PERIOD_DAYS);

  let charged = 0;
  for (const loan of overdueUnpaid) {
    const overdueDays = Math.ceil((Date.now() - new Date(loan.due_date)) - GRACE_PERIOD_DAYS * 86400000) / 86400000;
    const finePerDay = Number(process.env.FINE_PER_DAY || 5);
    const currentFine = Math.max(1, Math.ceil(overdueDays)) * finePerDay;

    const method = db.prepare(
      'SELECT * FROM saved_payment_methods WHERE user_id = ? AND is_default = 1 AND gateway = ?'
    ).get(loan.user_id, 'stripe');

    if (!method || !loan.stripe_customer_id) continue; // no card on file, skip silently

    try {
      const intent = await stripe.paymentIntents.create({
        amount: Math.round(currentFine * 100),
        currency: 'usd',
        customer: loan.stripe_customer_id,
        payment_method: method.payment_method_id,
        off_session: true,
        confirm: true,
        metadata: { auto_deduction: 'true', loan_id: String(loan.id) },
      });

      if (intent.status === 'succeeded') {
        db.prepare('UPDATE loans SET fine_amount = ?, fine_paid = 1 WHERE id = ?').run(currentFine, loan.id);
        db.prepare(`
          INSERT INTO payments (user_id, type, reference_id, amount, gateway, gateway_ref, status)
          VALUES (?, 'fine', ?, ?, 'stripe', ?, 'succeeded')
        `).run(loan.user_id, loan.id, currentFine, intent.id);

        await sendMail({
          to: loan.email,
          subject: 'Overdue fine automatically charged',
          html: `<p>Hi ${loan.name},</p><p>A fine of $${currentFine.toFixed(2)} for an overdue book was
                 automatically charged to your saved payment method.</p>`,
        });
        db.prepare('INSERT INTO notification_log (user_id, loan_id, type, detail) VALUES (?, ?, ?, ?)')
          .run(loan.user_id, loan.id, 'fine_charged', `Auto-charged $${currentFine.toFixed(2)}`);
        charged++;
      }
    } catch (e) {
      console.error(`[auto-fine-deduction] Failed to charge user ${loan.user_id} for loan ${loan.id}:`, e.message);
    }
  }
  console.log(`[auto-fine-deduction] Reviewed ${overdueUnpaid.length} overdue loan(s), charged ${charged}.`);
  return { reviewed: overdueUnpaid.length, charged };
}

function startAutoFineDeductionCron() {
  const schedule = process.env.AUTO_FINE_DEDUCTION_CRON || '0 9 * * *';
  cron.schedule(schedule, runAutoFineDeduction);
  console.log(`[auto-fine-deduction] Scheduled with pattern "${schedule}"`);
}

module.exports = { startAutoFineDeductionCron, runAutoFineDeduction };
