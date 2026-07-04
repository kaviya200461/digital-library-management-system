require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');
const { generateBookQRCode } = require('./utils/qrcode');

async function seed() {
  console.log('Seeding demo data...');

  const branchInsert = db.prepare('INSERT INTO branches (name, address) VALUES (?, ?)');
  const b1 = branchInsert.run('Central Library', '1 Main St, Springfield').lastInsertRowid;
  const b2 = branchInsert.run('Riverside Branch', '22 River Rd, Springfield').lastInsertRowid;

  const userInsert = db.prepare(
    'INSERT INTO users (name, email, password_hash, role, branch_id) VALUES (?, ?, ?, ?, ?)'
  );
  const pw = bcrypt.hashSync('password123', 10);
  userInsert.run('kaviya Admin', 'admin@library.local', pw, 'admin', b1);
  userInsert.run('kaviya Librarian', 'librarian@library.local', pw, 'librarian', b1);
  const memberId = userInsert.run('Mary Member', 'member@library.local', pw, 'member', b1).lastInsertRowid;

  const books = [
    { isbn: '9780141439518', title: 'Pride and Prejudice', author: 'Jane Austen', genre: 'Classic', description: 'A classic novel of manners.', ebook_price: 0 },
    { isbn: '9780451524935', title: '1984', author: 'George Orwell', genre: 'Dystopian', description: 'A dystopian social science fiction novel.', ebook_price: 4.99 },
    { isbn: '9780061120084', title: 'To Kill a Mockingbird', author: 'Harper Lee', genre: 'Classic', description: 'A novel about racial injustice.', ebook_price: 0 },
    { isbn: '9780743273565', title: 'The Great Gatsby', author: 'F. Scott Fitzgerald', genre: 'Classic', description: 'A story of the American dream.', ebook_price: 3.99 },
    { isbn: '9780544003415', title: 'The Lord of the Rings', author: 'J.R.R. Tolkien', genre: 'Fantasy', description: 'An epic high-fantasy novel.', ebook_price: 6.99 },
    { isbn: '9780553293357', title: 'Foundation', author: 'Isaac Asimov', genre: 'Science Fiction', description: 'The story of the Galactic Empire.', ebook_price: 5.49 },
  ];

  const bookInsert = db.prepare(`
    INSERT INTO books (isbn, title, author, genre, description, ebook_price) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const copyInsert = db.prepare('INSERT INTO book_copies (book_id, branch_id, copy_code, status) VALUES (?, ?, ?, ?)');

  const clientOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:4000';

  for (const book of books) {
    const info = bookInsert.run(book.isbn, book.title, book.author, book.genre, book.description, book.ebook_price);
    const bookId = info.lastInsertRowid;
    copyInsert.run(bookId, b1, `B${bookId}-${b1}-1`, 'available');
    copyInsert.run(bookId, b1, `B${bookId}-${b1}-2`, 'available');
    copyInsert.run(bookId, b2, `B${bookId}-${b2}-1`, 'available');
    const { relativePath } = await generateBookQRCode(bookId, clientOrigin);
    db.prepare('UPDATE books SET qr_code_path = ? WHERE id = ?').run(relativePath, bookId);
  }

  console.log('Seed complete.');
  console.log('Demo accounts (password: "password123" for all):');
  console.log('  Admin:      admin@library.local');
  console.log('  Librarian:  librarian@library.local');
  console.log('  Member:     member@library.local');
}

seed().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
