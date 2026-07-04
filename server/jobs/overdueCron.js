const cron = require('node-cron');
const db = require('../db');
const { sendMail } = require('../utils/email');

const GRACE_PERIOD_DAYS = Number(process.env.GRACE_PERIOD_DAYS || 3);

// Finds active loans that are due within 1 day (due soon) or already overdue,
// and emails the member automatically - only once per day per loan, tracked
// via last_notified_date so members aren't spammed.
async function runOverdueCheck() {
  const today = new Date().toISOString().slice(0, 10);

  const loans = db.prepare(`
    SELECT l.*, u.name as member_name, u.email as member_email, b.title
    FROM loans l
    JOIN users u ON u.id = l.user_id
    JOIN book_copies bc ON bc.id = l.copy_id
    JOIN books b ON b.id = bc.book_id
    WHERE l.return_date IS NULL
  `).all();

  let sent = 0;
  for (const loan of loans) {
    if (loan.last_notified_date === today) continue; // already notified today

    const due = new Date(loan.due_date);
    const now = new Date();
    const daysDiff = Math.ceil((due - now) / (1000 * 60 * 60 * 24));

    let type = null;
    let subject, message;
    if (daysDiff < 0) {
      type = 'overdue';
      const daysOverdue = Math.abs(daysDiff);
      subject = `Overdue: "${loan.title}" is ${daysOverdue} day(s) past due`;
      message = `<p>Hi ${loan.member_name},</p>
        <p>Your borrowed book <strong>${loan.title}</strong> was due on
        ${due.toDateString()} and is now <strong>${daysOverdue} day(s) overdue</strong>.</p>
        <p>Fines accrue at the configured daily rate after a ${GRACE_PERIOD_DAYS}-day grace period.
        Please return the book or renew it as soon as possible.</p>`;
    } else if (daysDiff <= 1) {
      type = 'due_soon';
      subject = `Reminder: "${loan.title}" is due soon`;
      message = `<p>Hi ${loan.member_name},</p>
        <p>Just a reminder that <strong>${loan.title}</strong> is due on ${due.toDateString()}.</p>`;
    }

    if (type) {
      try {
        await sendMail({ to: loan.member_email, subject, html: message });
        db.prepare('UPDATE loans SET last_notified_date = ? WHERE id = ?').run(today, loan.id);
        db.prepare('INSERT INTO notification_log (user_id, loan_id, type, detail) VALUES (?, ?, ?, ?)')
          .run(loan.user_id, loan.id, type, subject);
        sent++;
      } catch (e) {
        console.error(`Failed to send notification for loan ${loan.id}:`, e.message);
      }
    }
  }
  console.log(`[overdue-cron] Checked ${loans.length} active loans, sent ${sent} notification(s).`);
  return { checked: loans.length, sent };
}

function startOverdueCron() {
  const schedule = process.env.OVERDUE_CHECK_CRON || '0 8 * * *';
  cron.schedule(schedule, runOverdueCheck);
  console.log(`[overdue-cron] Scheduled with pattern "${schedule}"`);
}

module.exports = { startOverdueCron, runOverdueCheck };
