require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const authRoutes = require('./routes/auth');
const bookRoutes = require('./routes/books');
const loanRoutes = require('./routes/loans');
const reservationRoutes = require('./routes/reservations');
const fineRoutes = require('./routes/fines');
const paymentRoutes = require('./routes/payments');
const branchRoutes = require('./routes/branches');
const readingListRoutes = require('./routes/readingLists');
const analyticsRoutes = require('./routes/analytics');
const recommendationRoutes = require('./routes/recommendations');

const { startOverdueCron, runOverdueCheck } = require('./jobs/overdueCron');
const { startAutoFineDeductionCron, runAutoFineDeduction } = require('./jobs/autoFineDeduction');

const app = express();

app.use(cors());
// Stripe webhook needs the raw body, so mount it before the JSON parser
app.use('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }));
app.use(express.json());

// Static assets: frontend, uploaded e-books/covers, generated QR codes
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));
app.use('/qrcodes', express.static(path.join(__dirname, '..', 'qrcodes')));

app.use('/api/auth', authRoutes);
app.use('/api/books', bookRoutes);
app.use('/api/loans', loanRoutes);
app.use('/api/reservations', reservationRoutes);
app.use('/api/fines', fineRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/reading-lists', readingListRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/recommendations', recommendationRoutes);

// Manual trigger endpoints so the automated jobs can be demonstrated on demand
// without waiting for the cron schedule (useful for testing/demo purposes).
const { authRequired: _authRequired, requireRole: _requireRole } = require('./middleware/auth');
const db = require('./db');

// Circulation-desk convenience endpoint: given a book + branch, finds an
// available copy and the member by email, then issues it in one step.
app.post('/api/admin/resolve-and-issue', _authRequired, _requireRole('librarian', 'admin'), (req, res) => {
  const { book_id, branch_id, member_email } = req.body;
  const copy = db.prepare(
    "SELECT * FROM book_copies WHERE book_id = ? AND branch_id = ? AND status = 'available' LIMIT 1"
  ).get(book_id, branch_id);
  if (!copy) return res.status(409).json({ error: 'No available copy at that branch' });

  const member = db.prepare("SELECT * FROM users WHERE email = ? AND role = 'member'").get(member_email);
  if (!member) return res.status(404).json({ error: 'No member found with that email' });

  const LOAN_PERIOD_DAYS = Number(process.env.LOAN_PERIOD_DAYS || 14);
  const dueDate = new Date();
  dueDate.setDate(dueDate.getDate() + LOAN_PERIOD_DAYS);

  const info = db.prepare('INSERT INTO loans (copy_id, user_id, due_date) VALUES (?, ?, ?)')
    .run(copy.id, member.id, dueDate.toISOString());
  db.prepare("UPDATE book_copies SET status = 'issued' WHERE id = ?").run(copy.id);

  res.status(201).json({ loan: db.prepare('SELECT * FROM loans WHERE id = ?').get(info.lastInsertRowid) });
});

app.post('/api/admin/run-overdue-check', async (req, res) => {
  const result = await runOverdueCheck();
  res.json(result);
});
app.post('/api/admin/run-auto-fine-deduction', async (req, res) => {
  const result = await runAutoFineDeduction();
  res.json(result);
});

app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// Public, non-secret config the frontend needs to initialize payment SDKs
app.get('/api/config', (req, res) => {
  res.json({
    stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || null,
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || null,
    stripeEnabled: !!process.env.STRIPE_SECRET_KEY,
    razorpayEnabled: !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  });
});

// Fallback to index.html for any non-API route (simple multi-page app, but
// keeps deep links like /book.html?id=5 working from QR codes)
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'), (err) => {
    if (err) next();
  });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error', detail: err.message });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`Digital Library Management System running at http://localhost:${PORT}`);
  startOverdueCron();
  startAutoFineDeductionCron();
});
