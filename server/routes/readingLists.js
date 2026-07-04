const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();

router.get('/my', authRequired, (req, res) => {
  const lists = db.prepare('SELECT * FROM reading_lists WHERE user_id = ?').all(req.user.id);
  const withItems = lists.map(list => ({
    ...list,
    books: db.prepare(`
      SELECT b.* FROM reading_list_items rli JOIN books b ON b.id = rli.book_id WHERE rli.list_id = ?
    `).all(list.id),
  }));
  res.json({ lists: withItems });
});

// Publicly shareable reading list
router.get('/:id/public', (req, res) => {
  const list = db.prepare('SELECT * FROM reading_lists WHERE id = ? AND is_public = 1').get(req.params.id);
  if (!list) return res.status(404).json({ error: 'Reading list not found or not public' });
  const books = db.prepare(`
    SELECT b.* FROM reading_list_items rli JOIN books b ON b.id = rli.book_id WHERE rli.list_id = ?
  `).all(list.id);
  const owner = db.prepare('SELECT name FROM users WHERE id = ?').get(list.user_id);
  res.json({ list: { ...list, books, owner_name: owner?.name } });
});

router.post('/', authRequired, (req, res) => {
  const { name, is_public } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  const info = db.prepare('INSERT INTO reading_lists (user_id, name, is_public) VALUES (?, ?, ?)')
    .run(req.user.id, name, is_public ? 1 : 0);
  res.status(201).json({ list: db.prepare('SELECT * FROM reading_lists WHERE id = ?').get(info.lastInsertRowid) });
});

router.post('/:id/items', authRequired, (req, res) => {
  const list = db.prepare('SELECT * FROM reading_lists WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: 'Reading list not found' });
  const { book_id } = req.body;
  db.prepare('INSERT INTO reading_list_items (list_id, book_id) VALUES (?, ?)').run(list.id, book_id);
  res.status(201).json({ success: true });
});

router.delete('/:id/items/:bookId', authRequired, (req, res) => {
  const list = db.prepare('SELECT * FROM reading_lists WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: 'Reading list not found' });
  db.prepare('DELETE FROM reading_list_items WHERE list_id = ? AND book_id = ?').run(list.id, req.params.bookId);
  res.json({ success: true });
});

router.put('/:id', authRequired, (req, res) => {
  const list = db.prepare('SELECT * FROM reading_lists WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!list) return res.status(404).json({ error: 'Reading list not found' });
  const { is_public, name } = req.body;
  db.prepare('UPDATE reading_lists SET is_public = COALESCE(?, is_public), name = COALESCE(?, name) WHERE id = ?')
    .run(is_public === undefined ? null : (is_public ? 1 : 0), name || null, list.id);
  res.json({ list: db.prepare('SELECT * FROM reading_lists WHERE id = ?').get(list.id) });
});

router.delete('/:id', authRequired, (req, res) => {
  db.prepare('DELETE FROM reading_lists WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ success: true });
});

module.exports = router;
