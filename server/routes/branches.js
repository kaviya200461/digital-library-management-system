const express = require('express');
const db = require('../db');
const { authRequired, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', (req, res) => {
  res.json({ branches: db.prepare('SELECT * FROM branches ORDER BY name').all() });
});

router.post('/', authRequired, requireRole('admin'), (req, res) => {
  const { name, address } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  const info = db.prepare('INSERT INTO branches (name, address) VALUES (?, ?)').run(name, address || null);
  res.status(201).json({ branch: db.prepare('SELECT * FROM branches WHERE id = ?').get(info.lastInsertRowid) });
});

router.delete('/:id', authRequired, requireRole('admin'), (req, res) => {
  db.prepare('DELETE FROM branches WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

module.exports = router;
