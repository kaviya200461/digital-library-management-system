const express = require('express');
const db = require('../db');
const { authRequired, requireRole } = require('../middleware/auth');

const router = express.Router();

router.post('/', authRequired, (req, res) => {
  const { book_id, branch_id } = req.body;
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(book_id);
  if (!book) return res.status(404).json({ error: 'Book not found' });

  const info = db.prepare(
    'INSERT INTO reservations (book_id, user_id, branch_id) VALUES (?, ?, ?)'
  ).run(book_id, req.user.id, branch_id || null);
  res.status(201).json({ reservation: db.prepare('SELECT * FROM reservations WHERE id = ?').get(info.lastInsertRowid) });
});

router.get('/my', authRequired, (req, res) => {
  const reservations = db.prepare(`
    SELECT r.*, b.title, b.author, b.cover_url
    FROM reservations r JOIN books b ON b.id = r.book_id
    WHERE r.user_id = ? ORDER BY r.reserved_at DESC
  `).all(req.user.id);
  res.json({ reservations });
});

router.delete('/:id', authRequired, (req, res) => {
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ?').get(req.params.id);
  if (!reservation) return res.status(404).json({ error: 'Reservation not found' });
  if (reservation.user_id !== req.user.id && !['librarian', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = ?").run(req.params.id);
  res.json({ success: true });
});

router.get('/', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const reservations = db.prepare(`
    SELECT r.*, b.title, u.name as member_name, u.email as member_email
    FROM reservations r
    JOIN books b ON b.id = r.book_id
    JOIN users u ON u.id = r.user_id
    ORDER BY r.reserved_at DESC
  `).all();
  res.json({ reservations });
});

module.exports = router;
