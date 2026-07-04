renderHeader('catalog');

const params = new URLSearchParams(window.location.search);
const bookId = params.get('id');
const detailEl = document.getElementById('book-detail');

if (params.get('scanned') === '1') {
  document.getElementById('scanned-banner').innerHTML =
    `<div class="alert alert-success">Opened from QR code scan — this is the book you scanned.</div>`;
}

async function loadBook() {
  try {
    const { book } = await API.get(`/api/books/${bookId}`);
    render(book);
  } catch (e) {
    detailEl.innerHTML = `<div class="alert alert-error">${escapeHtml(e.message)}</div>`;
  }
}

function render(book) {
  const isAvailable = book.available_copies > 0;
  const user = API.user();
  const isMember = API.isLoggedIn();

  detailEl.innerHTML = `
    <div class="card" style="display:flex; gap:28px; flex-wrap:wrap;">
      <div style="flex:0 0 220px;">
        <div class="book-cover" style="height:280px; border-radius:6px;">
          ${book.cover_url ? `<img src="${escapeHtml(book.cover_url)}" alt="">` : `<span>${escapeHtml(book.title)}</span>`}
        </div>
        ${book.qr_code_path ? `
          <div class="mt-16 text-center">
            <div class="qr-box"><img src="${escapeHtml(book.qr_code_path)}" alt="QR code for this book"></div>
            <p class="text-muted mt-8" style="font-size:0.78rem;">Scan to open this book instantly</p>
          </div>` : ''}
      </div>
      <div style="flex:1; min-width:280px;">
        <span class="eyebrow">${escapeHtml(book.genre || 'General')}</span>
        <h1 style="margin-bottom:4px;">${escapeHtml(book.title)}</h1>
        <p class="text-muted" style="font-size:1.05rem;">${escapeHtml(book.author || 'Unknown author')}</p>
        ${book.isbn ? `<p class="mono text-muted" style="font-size:0.82rem;">ISBN ${escapeHtml(book.isbn)}</p>` : ''}
        <span class="badge ${isAvailable ? 'badge-available' : 'badge-unavailable'} mt-8">
          ${isAvailable ? `${book.available_copies} of ${book.total_copies} copies available` : 'All copies currently on loan'}
        </span>

        <p class="mt-16">${escapeHtml(book.description || 'No description available.')}</p>

        <div class="divider"></div>

        <h4>Availability by branch</h4>
        <div class="table-wrap mb-16">
          <table>
            <thead><tr><th>Branch</th><th>Available</th><th>Total copies</th></tr></thead>
            <tbody>
              ${(book.branches || []).map(b => `<tr><td>${escapeHtml(b.branch_name)}</td><td>${b.available}</td><td>${b.total}</td></tr>`).join('') || '<tr><td colspan="3" class="text-muted">Not yet stocked at any branch.</td></tr>'}
            </tbody>
          </table>
        </div>

        <div class="flex gap-12" style="flex-wrap:wrap;">
          <button id="reserve-btn">Reserve this book</button>
          ${renderEbookButton(book)}
          ${isMember ? '<button id="add-to-list-btn" class="btn-outline">Add to reading list</button>' : ''}
        </div>
        <div id="action-msg" class="mt-16"></div>
      </div>
    </div>
  `;

  document.getElementById('reserve-btn').addEventListener('click', () => reserve(book));
  const ebookBtn = document.getElementById('ebook-btn');
  if (ebookBtn) ebookBtn.addEventListener('click', () => handleEbook(book));
  const listBtn = document.getElementById('add-to-list-btn');
  if (listBtn) listBtn.addEventListener('click', () => addToReadingList(book));
}

function renderEbookButton(book) {
  if (!book.ebook_path) return '';
  const free = !book.ebook_price || Number(book.ebook_price) === 0;
  return `<button id="ebook-btn" class="btn-accent">
    ${free ? 'Download e-book (free)' : `Buy e-book — ${money(book.ebook_price)}`}
  </button>`;
}

async function reserve(book) {
  const msg = document.getElementById('action-msg');
  if (!API.isLoggedIn()) { window.location.href = '/login.html'; return; }
  try {
    await API.post('/api/reservations', { book_id: book.id });
    showAlert(msg, 'Reservation placed! We\'ll notify you when a copy becomes available.', 'success');
  } catch (e) { showAlert(msg, e.message); }
}

async function handleEbook(book) {
  const msg = document.getElementById('action-msg');
  if (!API.isLoggedIn()) { window.location.href = '/login.html'; return; }

  const free = !book.ebook_price || Number(book.ebook_price) === 0;
  if (free) {
    downloadEbook(book.id);
    return;
  }

  try {
    // Will throw 402 if purchase required
    downloadEbook(book.id);
  } catch (e) {}

  Payments.open({
    type: 'ebook_purchase',
    amount: book.ebook_price,
    reference_id: book.id,
    description: `E-book: ${book.title}`,
    onSuccess: () => {
      showAlert(document.getElementById('action-msg'), 'Purchase complete! Starting your download…', 'success');
      downloadEbook(book.id);
    },
  });
}

function downloadEbook(bookId) {
  // Using a direct authenticated fetch so the server's entitlement check runs,
  // then convert to a blob download (since <a href> can't carry the auth header).
  fetch(`/api/books/${bookId}/ebook`, { headers: { Authorization: `Bearer ${API.token()}` } })
    .then(async (resp) => {
      if (resp.status === 402) return; // needs purchase - handled by Payments flow
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || 'Download failed');
      }
      const blob = await resp.blob();
      const disposition = resp.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?(.+)"?/);
      const filename = match ? match[1].replace(/"/g, '') : 'ebook';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    })
    .catch(e => showAlert(document.getElementById('action-msg'), e.message));
}

async function addToReadingList(book) {
  const msg = document.getElementById('action-msg');
  try {
    const { lists } = await API.get('/api/reading-lists/my');
    let listId;
    if (lists.length === 0) {
      const name = prompt('Name your first reading list:', 'My reading list');
      if (!name) return;
      const { list } = await API.post('/api/reading-lists', { name });
      listId = list.id;
    } else {
      const options = lists.map((l, i) => `${i + 1}. ${l.name}`).join('\n');
      const choice = prompt(`Add to which list?\n${options}\n\nEnter a number, or type a new list name:`);
      if (!choice) return;
      const idx = Number(choice) - 1;
      if (!isNaN(idx) && lists[idx]) {
        listId = lists[idx].id;
      } else {
        const { list } = await API.post('/api/reading-lists', { name: choice });
        listId = list.id;
      }
    }
    await API.post(`/api/reading-lists/${listId}/items`, { book_id: book.id });
    showAlert(msg, 'Added to your reading list.', 'success');
  } catch (e) { showAlert(msg, e.message); }
}

loadBook();
