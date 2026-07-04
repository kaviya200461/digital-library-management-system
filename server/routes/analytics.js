const express = require('express');
const db = require('../db');
const { authRequired, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/dashboard', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const totalBooks = db.prepare('SELECT COUNT(*) c FROM books').get().c;
  const totalCopies = db.prepare('SELECT COUNT(*) c FROM book_copies').get().c;
  const availableCopies = db.prepare("SELECT COUNT(*) c FROM book_copies WHERE status = 'available'").get().c;
  const totalMembers = db.prepare("SELECT COUNT(*) c FROM users WHERE role = 'member'").get().c;
  const activeLoans = db.prepare('SELECT COUNT(*) c FROM loans WHERE return_date IS NULL').get().c;
  const overdueLoans = db.prepare("SELECT COUNT(*) c FROM loans WHERE return_date IS NULL AND due_date < datetime('now')").get().c;
  const totalFinesCollected = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE type='fine' AND status='succeeded'").get().s;
  const totalRevenue = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE status='succeeded'").get().s;

  const mostBorrowed = db.prepare(`
    SELECT b.id, b.title, b.author, COUNT(l.id) as borrow_count
    FROM books b
    JOIN book_copies bc ON bc.book_id = b.id
    JOIN loans l ON l.copy_id = bc.id
    GROUP BY b.id ORDER BY borrow_count DESC LIMIT 5
  `).all();

  const mostActiveMembers = db.prepare(`
    SELECT u.id, u.name, COUNT(l.id) as loan_count
    FROM users u JOIN loans l ON l.user_id = u.id
    WHERE u.role = 'member'
    GROUP BY u.id ORDER BY loan_count DESC LIMIT 5
  `).all();

  const inventoryByBranch = db.prepare(`
    SELECT br.name as branch, COUNT(bc.id) as total_copies,
      SUM(CASE WHEN bc.status='available' THEN 1 ELSE 0 END) as available
    FROM branches br LEFT JOIN book_copies bc ON bc.branch_id = br.id
    GROUP BY br.id
  `).all();

  const loansByMonth = db.prepare(`
    SELECT strftime('%Y-%m', issue_date) as month, COUNT(*) as count
    FROM loans GROUP BY month ORDER BY month DESC LIMIT 12
  `).all().reverse();

  const genreDistribution = db.prepare(`
    SELECT COALESCE(genre, 'Uncategorized') as genre, COUNT(*) as count FROM books GROUP BY genre
  `).all();

  res.json({
    summary: {
      totalBooks, totalCopies, availableCopies, totalMembers,
      activeLoans, overdueLoans, totalFinesCollected, totalRevenue,
    },
    mostBorrowed, mostActiveMembers, inventoryByBranch, loansByMonth, genreDistribution,
  });
});

module.exports = router;
