const express = require('express');
const db = require('../db');
const { authRequired, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/my', authRequired, (req, res) => {
  const fines = db.prepare(`
    SELECT l.id as loan_id, l.fine_amount, l.fine_paid, l.due_date, l.return_date, b.title
    FROM loans l
    JOIN book_copies bc ON bc.id = l.copy_id
    JOIN books b ON b.id = bc.book_id
    WHERE l.user_id = ? AND l.fine_amount > 0
    ORDER BY l.issue_date DESC
  `).all(req.user.id);
  res.json({ fines });
});

router.get('/', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const fines = db.prepare(`
    SELECT l.id as loan_id, l.fine_amount, l.fine_paid, u.name as member_name, u.email as member_email, b.title
    FROM loans l
    JOIN book_copies bc ON bc.id = l.copy_id
    JOIN books b ON b.id = bc.book_id
    JOIN users u ON u.id = l.user_id
    WHERE l.fine_amount > 0
    ORDER BY l.fine_paid ASC, l.issue_date DESC
  `).all();
  res.json({ fines });
});

// Manual (cash) fine settlement by a librarian
router.post('/:loanId/settle', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  db.prepare('UPDATE loans SET fine_paid = 1 WHERE id = ?').run(req.params.loanId);
  res.json({ success: true });
});

module.exports = router;
