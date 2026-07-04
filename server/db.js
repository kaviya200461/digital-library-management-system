// Uses Node's built-in node:sqlite module (stable in Node 22+) so the project
// runs with zero native compilation - no build tools, Python, or prebuilt
// binaries required on the host machine.
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'library.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  address TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member', -- member | librarian | admin
  branch_id INTEGER REFERENCES branches(id),
  stripe_customer_id TEXT,
  membership_paid INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS saved_payment_methods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  gateway TEXT NOT NULL DEFAULT 'stripe',
  payment_method_id TEXT NOT NULL,
  is_default INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  isbn TEXT,
  title TEXT NOT NULL,
  author TEXT,
  genre TEXT,
  description TEXT,
  cover_url TEXT,
  ebook_path TEXT,
  ebook_price REAL DEFAULT 0,
  qr_code_path TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- physical copies, one row per copy per branch, enables multi-branch support
CREATE TABLE IF NOT EXISTS book_copies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  copy_code TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'available' -- available | issued | reserved | lost
);

CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  copy_id INTEGER NOT NULL REFERENCES book_copies(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  issue_date TEXT DEFAULT CURRENT_TIMESTAMP,
  due_date TEXT NOT NULL,
  return_date TEXT,
  fine_amount REAL DEFAULT 0,
  fine_paid INTEGER DEFAULT 0,
  last_notified_date TEXT
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  branch_id INTEGER REFERENCES branches(id),
  status TEXT NOT NULL DEFAULT 'pending', -- pending | fulfilled | cancelled
  reserved_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL, -- fine | membership | ebook_purchase
  reference_id INTEGER, -- loan id for fine, book id for ebook_purchase
  amount REAL NOT NULL,
  gateway TEXT NOT NULL DEFAULT 'stripe',
  gateway_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | succeeded | failed
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ebook_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  book_id INTEGER NOT NULL REFERENCES books(id),
  payment_id INTEGER REFERENCES payments(id),
  purchased_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS reading_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  is_public INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS reading_list_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id INTEGER NOT NULL REFERENCES reading_lists(id) ON DELETE CASCADE,
  book_id INTEGER NOT NULL REFERENCES books(id)
);

CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  loan_id INTEGER REFERENCES loans(id),
  type TEXT NOT NULL, -- overdue | due_soon | fine_charged | reservation_ready
  sent_at TEXT DEFAULT CURRENT_TIMESTAMP,
  detail TEXT
);
`);

module.exports = db;
