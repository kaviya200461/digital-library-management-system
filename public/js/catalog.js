renderHeader('catalog');

const resultsEl = document.getElementById('results');
const emptyEl = document.getElementById('empty');
const branchSelect = document.getElementById('branch');

async function loadBranches() {
  try {
    const { branches } = await API.get('/api/branches');
    branches.forEach(b => {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = b.name;
      branchSelect.appendChild(opt);
    });
  } catch (e) { /* branches are optional filter */ }
}

function bookCard(book) {
  const isAvailable = book.available_copies > 0;
  const cover = book.cover_url
    ? `<img src="${escapeHtml(book.cover_url)}" alt="">`
    : `<span>${escapeHtml(book.title)}</span>`;
  return `
    <a class="book-card" href="/book.html?id=${book.id}">
      <div class="book-cover">${cover}</div>
      <div class="book-info">
        <div class="book-title">${escapeHtml(book.title)}</div>
        <div class="book-author">${escapeHtml(book.author || 'Unknown author')}</div>
        <span class="badge ${isAvailable ? 'badge-available' : 'badge-unavailable'}">
          ${isAvailable ? `${book.available_copies} available` : 'All copies out'}
        </span>
        ${book.genre ? `<span class="badge badge-neutral mt-8">${escapeHtml(book.genre)}</span>` : ''}
      </div>
    </a>
  `;
}

async function search() {
  const params = new URLSearchParams();
  const search = document.getElementById('search').value.trim();
  const genre = document.getElementById('genre').value.trim();
  const branch_id = branchSelect.value;
  if (search) params.set('search', search);
  if (genre) params.set('genre', genre);
  if (branch_id) params.set('branch_id', branch_id);

  resultsEl.innerHTML = '<p class="text-muted">Loading…</p>';
  try {
    const { books } = await API.get('/api/books?' + params.toString());
    if (books.length === 0) {
      resultsEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
    } else {
      emptyEl.classList.add('hidden');
      resultsEl.innerHTML = books.map(bookCard).join('');
    }
  } catch (e) {
    resultsEl.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
  }
}

document.getElementById('search-btn').addEventListener('click', search);
['search', 'genre'].forEach(id => {
  document.getElementById(id).addEventListener('keydown', e => { if (e.key === 'Enter') search(); });
});
branchSelect.addEventListener('change', search);

loadBranches();
search();
