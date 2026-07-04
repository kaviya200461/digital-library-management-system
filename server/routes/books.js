const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const db = require('../db');
const { authRequired, authOptional, requireRole } = require('../middleware/auth');
const { generateBookQRCode } = require('../utils/qrcode');
const { fetchBookByISBN } = require('../utils/isbnFetch');

const router = express.Router();

const ebookDir = path.join(__dirname, '..', '..', 'uploads', 'ebooks');
const coverDir = path.join(__dirname, '..', '..', 'uploads', 'covers');
[ebookDir, coverDir].forEach(d => fs.existsSync(d) || fs.mkdirSync(d, { recursive: true }));

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, file.fieldname === 'ebook' ? ebookDir : coverDir);
    },
    filename: (req, file, cb) => {
      const safe = Date.now() + '-' + file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
      cb(null, safe);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});
const csvUpload = multer({ storage: multer.memoryStorage() });

function withAvailability(book) {
  const copies = db.prepare('SELECT * FROM book_copies WHERE book_id = ?').all(book.id);
  const branches = db.prepare(`
    SELECT b.id as branch_id, b.name as branch_name,
      SUM(CASE WHEN bc.status = 'available' THEN 1 ELSE 0 END) as available,
      COUNT(*) as total
    FROM book_copies bc JOIN branches b ON b.id = bc.branch_id
    WHERE bc.book_id = ? GROUP BY b.id
  `).all(book.id);
  return {
    ...book,
    total_copies: copies.length,
    available_copies: copies.filter(c => c.status === 'available').length,
    branches,
  };
}

// GET /api/books?search=&genre=&author=&branch_id=
router.get('/', (req, res) => {
  const { search, genre, author, branch_id } = req.query;
  let sql = 'SELECT DISTINCT books.* FROM books';
  const clauses = [];
  const params = [];
  if (branch_id) {
    sql += ' JOIN book_copies bc ON bc.book_id = books.id';
    clauses.push('bc.branch_id = ?');
    params.push(branch_id);
  }
  if (search) {
    clauses.push('(books.title LIKE ? OR books.author LIKE ? OR books.isbn LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (genre) { clauses.push('books.genre LIKE ?'); params.push(`%${genre}%`); }
  if (author) { clauses.push('books.author LIKE ?'); params.push(`%${author}%`); }
  if (clauses.length) sql += ' WHERE ' + clauses.join(' AND ');
  sql += ' ORDER BY books.title';
  const books = db.prepare(sql).all(...params);
  res.json({ books: books.map(withAvailability) });
});

router.get('/:id', (req, res) => {
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  res.json({ book: withAvailability(book) });
});

// Create a book (librarian/admin), with optional ebook + cover upload, and
// auto-generates its QR code.
router.post('/', authRequired, requireRole('librarian', 'admin'),
  upload.fields([{ name: 'ebook', maxCount: 1 }, { name: 'cover', maxCount: 1 }]),
  async (req, res) => {
    const { isbn, title, author, genre, description, ebook_price, branch_id, copies } = req.body;
    if (!title) return res.status(400).json({ error: 'title is required' });

    const ebookFile = req.files?.ebook?.[0];
    const coverFile = req.files?.cover?.[0];

    const info = db.prepare(`
      INSERT INTO books (isbn, title, author, genre, description, cover_url, ebook_path, ebook_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      isbn || null, title, author || null, genre || null, description || null,
      coverFile ? `/uploads/covers/${coverFile.filename}` : (req.body.cover_url || null),
      ebookFile ? `/uploads/ebooks/${ebookFile.filename}` : null,
      Number(ebook_price) || 0
    );
    const bookId = info.lastInsertRowid;

    const numCopies = Number(copies) || 1;
    if (branch_id) {
      const insertCopy = db.prepare('INSERT INTO book_copies (book_id, branch_id, copy_code, status) VALUES (?, ?, ?, ?)');
      for (let i = 1; i <= numCopies; i++) {
        insertCopy.run(bookId, branch_id, `B${bookId}-${branch_id}-${i}`, 'available');
      }
    }

    const clientOrigin = process.env.CLIENT_ORIGIN || `${req.protocol}://${req.get('host')}`;
    const { relativePath } = await generateBookQRCode(bookId, clientOrigin);
    db.prepare('UPDATE books SET qr_code_path = ? WHERE id = ?').run(relativePath, bookId);

    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
    res.status(201).json({ book: withAvailability(book) });
  }
);

router.put('/:id', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const fields = ['isbn', 'title', 'author', 'genre', 'description', 'ebook_price'];
  const updates = [];
  const params = [];
  fields.forEach(f => {
    if (req.body[f] !== undefined) { updates.push(`${f} = ?`); params.push(req.body[f]); }
  });
  if (updates.length) {
    params.push(req.params.id);
    db.prepare(`UPDATE books SET ${updates.join(', ')} WHERE id = ?`).run(...params);
  }
  res.json({ book: withAvailability(db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id)) });
});

router.delete('/:id', authRequired, requireRole('admin'), (req, res) => {
  db.prepare('DELETE FROM books WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// Add more physical copies to a branch (multi-branch support)
router.post('/:id/copies', authRequired, requireRole('librarian', 'admin'), (req, res) => {
  const { branch_id, quantity } = req.body;
  const bookId = req.params.id;
  const qty = Number(quantity) || 1;
  const insertCopy = db.prepare('INSERT INTO book_copies (book_id, branch_id, copy_code, status) VALUES (?, ?, ?, ?)');
  const existingCount = db.prepare('SELECT COUNT(*) c FROM book_copies WHERE book_id = ?').get(bookId).c;
  for (let i = 1; i <= qty; i++) {
    insertCopy.run(bookId, branch_id, `B${bookId}-${branch_id}-${existingCount + i}`, 'available');
  }
  res.json({ book: withAvailability(db.prepare('SELECT * FROM books WHERE id = ?').get(bookId)) });
});

// E-book download: free if ebook_price is 0, otherwise requires a completed purchase
router.get('/:id/ebook', authRequired, (req, res) => {
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!book || !book.ebook_path) return res.status(404).json({ error: 'No e-book available for this title' });

  if (Number(book.ebook_price) > 0) {
    const purchase = db.prepare(
      'SELECT * FROM ebook_purchases WHERE user_id = ? AND book_id = ?'
    ).get(req.user.id, book.id);
    if (!purchase && req.user.role === 'member') {
      return res.status(402).json({ error: 'Purchase required', price: book.ebook_price });
    }
  }
  const filePath = path.join(__dirname, '..', '..', book.ebook_path.replace(/^\//, ''));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File missing on server' });
  res.download(filePath, `${book.title.replace(/[^a-z0-9]/gi, '_')}${path.extname(filePath)}`);
});

// Regenerate / fetch QR code image reference
router.get('/:id/qrcode', (req, res) => {
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  res.json({ qr_code_path: book.qr_code_path });
});

// Bulk import via CSV with ISBN auto-fetch. CSV columns: isbn,branch_id,copies
router.post('/bulk-import', authRequired, requireRole('librarian', 'admin'), csvUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'CSV file is required (field name: file)' });
  let records;
  try {
    records = parse(req.file.buffer.toString('utf-8'), { columns: true, skip_empty_lines: true, trim: true });
  } catch (e) {
    return res.status(400).json({ error: 'Could not parse CSV: ' + e.message });
  }

  const results = [];
  const clientOrigin = process.env.CLIENT_ORIGIN || `${req.protocol}://${req.get('host')}`;

  for (const row of records) {
    const isbn = row.isbn || row.ISBN;
    if (!isbn) { results.push({ isbn: null, status: 'skipped', reason: 'missing isbn' }); continue; }

    const existing = db.prepare('SELECT * FROM books WHERE isbn = ?').get(isbn);
    let bookId;
    if (existing) {
      bookId = existing.id;
    } else {
      const meta = await fetchBookByISBN(isbn);
      const title = meta?.title || row.title || `Untitled (${isbn})`;
      const author = meta?.author || row.author || 'Unknown';
      const genre = meta?.genre || row.genre || 'General';
      const info = db.prepare(
        'INSERT INTO books (isbn, title, author, genre, description, cover_url) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(isbn, title, author, genre, meta?.description || '', meta?.cover_url || null);
      bookId = info.lastInsertRowid;
      const { relativePath } = await generateBookQRCode(bookId, clientOrigin);
      db.prepare('UPDATE books SET qr_code_path = ? WHERE id = ?').run(relativePath, bookId);
    }

    const branchId = row.branch_id || null;
    const copies = Number(row.copies) || 1;
    if (branchId) {
      const existingCount = db.prepare('SELECT COUNT(*) c FROM book_copies WHERE book_id = ?').get(bookId).c;
      const insertCopy = db.prepare('INSERT INTO book_copies (book_id, branch_id, copy_code, status) VALUES (?, ?, ?, ?)');
      for (let i = 1; i <= copies; i++) {
        insertCopy.run(bookId, branchId, `B${bookId}-${branchId}-${existingCount + i}`, 'available');
      }
    }
    results.push({ isbn, book_id: bookId, status: existing ? 'existing_updated' : 'created' });
  }

  res.json({ imported: results.length, results });
});

module.exports = router;
