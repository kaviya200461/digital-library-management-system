const express = require('express');
const db = require('../db');
const { authRequired } = require('../middleware/auth');

const router = express.Router();

// Content-based recommendation engine: suggests books whose genre/author
// matches the member's borrowing history, ranked by frequency, excluding
// books they've already borrowed.
router.get('/', authRequired, (req, res) => {
  const history = db.prepare(`
    SELECT b.genre, b.author, b.id as book_id
    FROM loans l
    JOIN book_copies bc ON bc.id = l.copy_id
    JOIN books b ON b.id = bc.book_id
    WHERE l.user_id = ?
  `).all(req.user.id);

  if (history.length === 0) {
    // cold start: return most popular books overall
    const popular = db.prepare(`
      SELECT b.*, COUNT(l.id) as borrow_count
      FROM books b
      LEFT JOIN book_copies bc ON bc.book_id = b.id
      LEFT JOIN loans l ON l.copy_id = bc.id
      GROUP BY b.id ORDER BY borrow_count DESC LIMIT 10
    `).all();
    return res.json({ recommendations: popular, strategy: 'popular (no borrowing history yet)' });
  }

  const genreCounts = {};
  const authorCounts = {};
  const borrowedIds = new Set();
  history.forEach(h => {
    borrowedIds.add(h.book_id);
    if (h.genre) genreCounts[h.genre] = (genreCounts[h.genre] || 0) + 1;
    if (h.author) authorCounts[h.author] = (authorCounts[h.author] || 0) + 1;
  });
  const topGenres = Object.entries(genreCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
  const topAuthors = Object.entries(authorCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a]) => a);

  const candidates = db.prepare('SELECT * FROM books').all()
    .filter(b => !borrowedIds.has(b.id));

  const scored = candidates.map(b => {
    let score = 0;
    if (topGenres.includes(b.genre)) score += 2;
    if (topAuthors.includes(b.author)) score += 3;
    return { ...b, score };
  }).filter(b => b.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  res.json({ recommendations: scored, strategy: 'based on your borrowing history', top_genres: topGenres, top_authors: topAuthors });
});

module.exports = router;
