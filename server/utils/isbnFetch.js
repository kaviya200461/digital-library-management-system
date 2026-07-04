const fetch = require('node-fetch');

// Auto-fetches title/author/cover/genre metadata for a given ISBN from the
// free Open Library API. Used by the bulk-import (CSV) feature so librarians
// only need to supply ISBNs and quantities.
async function fetchBookByISBN(isbn) {
  const clean = String(isbn).trim().replace(/[-\s]/g, '');
  if (!clean) return null;
  try {
    const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${clean}&format=json&jscmd=data`;
    const resp = await fetch(url, { timeout: 8000 });
    if (!resp.ok) return null;
    const data = await resp.json();
    const record = data[`ISBN:${clean}`];
    if (!record) return null;
    return {
      isbn: clean,
      title: record.title || 'Unknown title',
      author: (record.authors || []).map(a => a.name).join(', ') || 'Unknown author',
      genre: (record.subjects || []).slice(0, 1).map(s => s.name).join(', ') || 'General',
      cover_url: record.cover ? (record.cover.medium || record.cover.small) : null,
      description: record.notes || record.subtitle || '',
    };
  } catch (e) {
    console.error(`ISBN lookup failed for ${isbn}:`, e.message);
    return null;
  }
}

module.exports = { fetchBookByISBN };
