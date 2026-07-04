const QRCode = require('qrcode');
const path = require('path');
const fs = require('fs');

const qrDir = path.join(__dirname, '..', '..', 'qrcodes');
if (!fs.existsSync(qrDir)) fs.mkdirSync(qrDir, { recursive: true });

// Generates a QR code image encoding a deep-link to the book's page.
// When scanned with the in-app scanner (or any QR app), it opens the book
// so it can be checked out / viewed immediately - this satisfies the
// "scan and the corresponding book opens" requirement.
async function generateBookQRCode(bookId, clientOrigin) {
  const targetUrl = `${clientOrigin}/book.html?id=${bookId}&scanned=1`;
  const fileName = `book-${bookId}.png`;
  const filePath = path.join(qrDir, fileName);
  await QRCode.toFile(filePath, targetUrl, {
    errorCorrectionLevel: 'H',
    width: 400,
    margin: 2,
  });
  return { relativePath: `/qrcodes/${fileName}`, targetUrl };
}

module.exports = { generateBookQRCode };
