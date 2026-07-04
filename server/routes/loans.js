const express = require('express');
const db = require('../db');
const { authRequired, requireRole } = require('../middleware/auth');

const router = express.Router();

const LOAN_PERIOD_DAYS = Number(process.env.LOAN_PERIOD_DAYS || 14);
const FINE_PER_DAY = Number(process.env.FINE_PER_DAY || 5);
const GRACE_PERIOD_DAYS = Number(process.env.GRACE_PERIOD_DAYS || 3);

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

// Computes the current overdue fine for a loan (automated fine calculation)
function computeFine(loan) {
  const endDate = loan.return_date ? new Date(loan.return_date) : new Date();
  const due = new Date(loan.due_date);
  const graceEnd = addDays(due, GRACE_PERIOD_DAYS);
  if (endDate <= new Date(graceEnd)) return 0;
  const overdueDays = Math.ceil((endDate - new Date(graceEnd)) / (1000 * 60 * 60 * 24));
  return Math.max(0, overdueDays) * FINE_PER_DAY;
}

// Issue a book: librarian scans/selects a copy and a member
router.post('/issue', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const { copy_id, user_id } = req.body;
  const copy = db.prepare('SELECT * FROM book_copies WHERE id = ?').get(copy_id);
  if (!copy) return res.status(404).json({ error: 'Copy not found' });
  if (copy.status !== 'available') return res.status(409).json({ error: 'This copy is not available' });

  const dueDate = addDays(new Date(), LOAN_PERIOD_DAYS);
  const info = db.prepare(
    'INSERT INTO loans (copy_id, user_id, due_date) VALUES (?, ?, ?)'
  ).run(copy_id, user_id, dueDate);
  db.prepare('UPDATE book_copies SET status = ? WHERE id = ?').run('issued', copy_id);

  res.status(201).json({ loan: db.prepare('SELECT * FROM loans WHERE id = ?').get(info.lastInsertRowid) });
});

// Return a book: calculates fine automatically based on due date
router.post('/return', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const { loan_id } = req.body;
  const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loan_id);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });
  if (loan.return_date) return res.status(409).json({ error: 'This loan was already returned' });

  const returnDate = new Date().toISOString();
  const fine = computeFine({ ...loan, return_date: returnDate });

  db.prepare('UPDATE loans SET return_date = ?, fine_amount = ? WHERE id = ?').run(returnDate, fine, loan_id);
  db.prepare('UPDATE book_copies SET status = ? WHERE id = ?').run('available', loan.copy_id);

  // fulfil oldest pending reservation for this book, if any
  const copy = db.prepare('SELECT * FROM book_copies WHERE id = ?').get(loan.copy_id);
  const reservation = db.prepare(
    "SELECT * FROM reservations WHERE book_id = ? AND status = 'pending' ORDER BY reserved_at ASC LIMIT 1"
  ).get(copy.book_id);
  if (reservation) {
    db.prepare("UPDATE reservations SET status = 'fulfilled' WHERE id = ?").run(reservation.id);
    db.prepare("UPDATE book_copies SET status = 'reserved' WHERE id = ?").run(loan.copy_id);
  }

  res.json({ loan: db.prepare('SELECT * FROM loans WHERE id = ?').get(loan_id), fine });
});

router.get('/my', authRequired, (req, res) => {
  const loans = db.prepare(`
    SELECT l.*, bc.copy_code, b.id as book_id, b.title, b.author, b.cover_url
    FROM loans l
    JOIN book_copies bc ON bc.id = l.copy_id
    JOIN books b ON b.id = bc.book_id
    WHERE l.user_id = ?
    ORDER BY l.issue_date DESC
  `).all(req.user.id);
  const withFines = loans.map(l => ({ ...l, current_fine: l.return_date ? l.fine_amount : computeFine(l) }));
  res.json({ loans: withFines });
});

router.get('/', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const { status } = req.query; // 'active' | 'overdue' | 'returned'
  let loans = db.prepare(`
    SELECT l.*, bc.copy_code, bc.branch_id, b.title, u.name as member_name, u.email as member_email
    FROM loans l
    JOIN book_copies bc ON bc.id = l.copy_id
    JOIN books b ON b.id = bc.book_id
    JOIN users u ON u.id = l.user_id
    ORDER BY l.issue_date DESC
  `).all();
  loans = loans.map(l => ({ ...l, current_fine: l.return_date ? l.fine_amount : computeFine(l) }));
  if (status === 'active') loans = loans.filter(l => !l.return_date);
  if (status === 'returned') loans = loans.filter(l => l.return_date);
  if (status === 'overdue') loans = loans.filter(l => !l.return_date && new Date(l.due_date) < new Date());
  res.json({ loans });
});

module.exports = router;
module.exports.computeFine = computeFine;
