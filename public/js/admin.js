renderHeader('admin');
if (!requireAuth(['librarian', 'admin'])) { /* redirected */ }

const me = API.user();
document.getElementById('role-badge').textContent = me.role === 'admin' ? 'Administrator' : 'Librarian';
if (me.role === 'admin') document.querySelectorAll('.admin-only').forEach(el => el.classList.remove('hidden'));

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('main section').forEach(s => s.classList.add('hidden'));
  document.getElementById(`tab-${tab}`).classList.remove('hidden');
  loaders[tab]();
}
const loaders = {
  circulation: loadCirculation,
  books: loadBooks,
  import: loadImport,
  branches: loadBranches,
  fines: loadAdminFines,
  reservations: loadAdminReservations,
  analytics: loadAnalytics,
  staff: loadStaff,
};

let branchCache = [];
async function ensureBranches() {
  if (!branchCache.length) branchCache = (await API.get('/api/branches')).branches;
  return branchCache;
}

// ================= Circulation: issue / return =================
async function loadCirculation() {
  const el = document.getElementById('tab-circulation');
  el.innerHTML = `
    <div class="grid" style="grid-template-columns: 1fr 1fr; gap:24px;">
      <div class="card">
        <h4>Issue a book</h4>
        <label for="issue-book-search">Find book (title or ISBN)</label>
        <input id="issue-book-search" placeholder="Start typing…">
        <div id="issue-book-results" class="mb-16"></div>
        <label for="issue-member-email">Member email</label>
        <input id="issue-member-email" placeholder="member@library.local">
        <button id="issue-btn">Issue selected copy</button>
        <div id="issue-msg" class="mt-16"></div>
      </div>
      <div class="card">
        <h4>Return a book</h4>
        <p class="text-muted" style="font-size:0.85rem;">Active loans — click Return to check a book back in
          (fines are calculated automatically).</p>
        <div id="active-loans-list">Loading…</div>
      </div>
    </div>
  `;
  let selectedCopyId = null;

  document.getElementById('issue-book-search').addEventListener('input', async (e) => {
    const q = e.target.value.trim();
    const resultsEl = document.getElementById('issue-book-results');
    if (!q) { resultsEl.innerHTML = ''; return; }
    const { books } = await API.get(`/api/books?search=${encodeURIComponent(q)}`);
    resultsEl.innerHTML = books.slice(0, 6).map(b => `
      <div class="card" style="padding:10px; margin-bottom:6px;">
        <div class="flex-between">
          <div><strong>${escapeHtml(b.title)}</strong> <span class="text-muted">— ${escapeHtml(b.author || '')}</span></div>
        </div>
        <div class="mt-8" style="font-size:0.82rem;">
          ${(b.branches || []).map(br => `
            <label style="display:inline-flex; align-items:center; gap:4px; margin-right:12px; font-weight:400;">
              <input type="radio" name="copy-choice" data-book="${b.id}" data-branch="${br.branch_id}" style="width:auto;margin:0;" ${br.available < 1 ? 'disabled' : ''}>
              ${escapeHtml(br.branch_name)} (${br.available} available)
            </label>`).join('') || '<span class="text-muted">No copies stocked</span>'}
        </div>
      </div>
    `).join('') || '<p class="text-muted">No matches.</p>';

    resultsEl.querySelectorAll('input[name="copy-choice"]').forEach(radio => {
      radio.addEventListener('change', async () => {
        // resolve to an actual available copy id via a small server helper query
        const bookId = radio.dataset.book, branchId = radio.dataset.branch;
        const { book } = await API.get(`/api/books/${bookId}`);
        selectedCopyId = { bookId, branchId, title: book.title };
      });
    });
  });

  document.getElementById('issue-btn').addEventListener('click', async () => {
    const msg = document.getElementById('issue-msg');
    const email = document.getElementById('issue-member-email').value.trim();
    if (!selectedCopyId || !email) { showAlert(msg, 'Pick a copy and enter the member email.'); return; }
    try {
      // Look up an available copy id for the chosen book+branch, then issue it.
      const result = await API.post('/api/admin/resolve-and-issue', {
        book_id: selectedCopyId.bookId, branch_id: selectedCopyId.branchId, member_email: email,
      });
      showAlert(msg, `Issued "${selectedCopyId.title}" — due ${formatDate(result.loan.due_date)}.`, 'success');
      loadCirculation();
    } catch (e) { showAlert(msg, e.message); }
  });

  loadActiveLoans();
}

async function loadActiveLoans() {
  const el = document.getElementById('active-loans-list');
  const { loans } = await API.get('/api/loans?status=active');
  if (loans.length === 0) { el.innerHTML = '<p class="text-muted">No active loans.</p>'; return; }
  el.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Book</th><th>Member</th><th>Due</th><th>Fine</th><th></th></tr></thead>
    <tbody>${loans.map(l => `
      <tr>
        <td>${escapeHtml(l.title)}</td>
        <td>${escapeHtml(l.member_name)}</td>
        <td>${formatDate(l.due_date)} ${new Date(l.due_date) < new Date() ? '<span class="badge badge-unavailable">overdue</span>' : ''}</td>
        <td>${l.current_fine > 0 ? money(l.current_fine) : '—'}</td>
        <td><button class="btn-sm return-btn" data-id="${l.id}">Return</button></td>
      </tr>`).join('')}</tbody>
  </table></div>`;
  el.querySelectorAll('.return-btn').forEach(btn => btn.addEventListener('click', async () => {
    await API.post('/api/loans/return', { loan_id: Number(btn.dataset.id) });
    loadActiveLoans();
  }));
}

// ================= Manage books =================
async function loadBooks() {
  const el = document.getElementById('tab-books');
  el.innerHTML = `
    <div class="card mb-16">
      <h4>Add a new book</h4>
      <form id="add-book-form">
        <div class="field-row">
          <div><label>Title *</label><input name="title" required></div>
          <div><label>Author</label><input name="author"></div>
          <div><label>ISBN</label><input name="isbn"></div>
        </div>
        <div class="field-row">
          <div><label>Genre</label><input name="genre"></div>
          <div><label>E-book price (0 = free/none)</label><input name="ebook_price" type="number" step="0.01" value="0"></div>
          <div><label>Branch to stock</label><select name="branch_id" id="add-book-branch"></select></div>
        </div>
        <div class="field-row">
          <div><label>Copies at that branch</label><input name="copies" type="number" min="1" value="1"></div>
          <div><label>Cover image</label><input name="cover" type="file" accept="image/*"></div>
          <div><label>E-book file (PDF/EPUB)</label><input name="ebook" type="file" accept=".pdf,.epub"></div>
        </div>
        <label>Description</label><textarea name="description" rows="2"></textarea>
        <button type="submit">Add book &amp; generate QR code</button>
      </form>
      <div id="add-book-msg" class="mt-16"></div>
    </div>
    <div class="card">
      <h4>All books</h4>
      <input id="book-manage-search" placeholder="Filter…" class="mb-16">
      <div id="manage-books-list">Loading…</div>
    </div>
  `;
  const branches = await ensureBranches();
  const sel = document.getElementById('add-book-branch');
  sel.innerHTML = '<option value="">— none yet —</option>' + branches.map(b => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join('');

  document.getElementById('add-book-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('add-book-msg');
    const fd = new FormData(e.target);
    try {
      await API.post('/api/books', fd, { isForm: true });
      showAlert(msg, 'Book added and QR code generated.', 'success');
      e.target.reset();
      renderManageList();
    } catch (err) { showAlert(msg, err.message); }
  });

  document.getElementById('book-manage-search').addEventListener('input', () => renderManageList());
  renderManageList();
}

async function renderManageList() {
  const el = document.getElementById('manage-books-list');
  const q = document.getElementById('book-manage-search')?.value || '';
  const { books } = await API.get(`/api/books${q ? '?search=' + encodeURIComponent(q) : ''}`);
  el.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Title</th><th>Author</th><th>Copies</th><th>QR</th><th></th></tr></thead>
    <tbody>${books.map(b => `
      <tr>
        <td><a href="/book.html?id=${b.id}" target="_blank">${escapeHtml(b.title)}</a></td>
        <td>${escapeHtml(b.author || '')}</td>
        <td>${b.available_copies}/${b.total_copies}</td>
        <td>${b.qr_code_path ? `<img src="${b.qr_code_path}" style="width:36px;height:36px;">` : '—'}</td>
        <td>
          <button class="btn-sm btn-outline add-copies-btn" data-id="${b.id}">+ Copies</button>
          <button class="btn-sm btn-danger delete-book-btn" data-id="${b.id}">Delete</button>
        </td>
      </tr>`).join('') || '<tr><td colspan="5" class="text-muted">No books found.</td></tr>'}</tbody>
  </table></div>`;

  el.querySelectorAll('.delete-book-btn').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Delete this book permanently?')) return;
    await API.del(`/api/books/${btn.dataset.id}`);
    renderManageList();
  }));
  el.querySelectorAll('.add-copies-btn').forEach(btn => btn.addEventListener('click', async () => {
    const branches = await ensureBranches();
    const options = branches.map((b, i) => `${i + 1}. ${b.name}`).join('\n');
    const choice = prompt(`Add copies to which branch?\n${options}`);
    const idx = Number(choice) - 1;
    if (!branches[idx]) return;
    const qty = Number(prompt('How many copies?', '1')) || 1;
    await API.post(`/api/books/${btn.dataset.id}/copies`, { branch_id: branches[idx].id, quantity: qty });
    renderManageList();
  }));
}

// ================= Bulk import =================
async function loadImport() {
  const el = document.getElementById('tab-import');
  const branches = await ensureBranches();
  el.innerHTML = `
    <div class="card">
      <h4>Bulk import via CSV</h4>
      <p class="text-muted">CSV columns: <span class="mono">isbn,branch_id,copies</span>. Titles, authors, genres, and
        cover art are auto-fetched from the ISBN where possible.</p>
      <p class="text-muted" style="font-size:0.82rem;">Available branch IDs: ${branches.map(b => `${b.id} = ${escapeHtml(b.name)}`).join(', ') || 'none yet — add a branch first'}</p>
      <input id="csv-file" type="file" accept=".csv">
      <button id="import-btn">Import</button>
      <div id="import-msg" class="mt-16"></div>
    </div>
  `;
  document.getElementById('import-btn').addEventListener('click', async () => {
    const msg = document.getElementById('import-msg');
    const file = document.getElementById('csv-file').files[0];
    if (!file) { showAlert(msg, 'Choose a CSV file first.'); return; }
    const fd = new FormData();
    fd.append('file', file);
    msg.innerHTML = '<p class="text-muted">Importing (fetching ISBN metadata)…</p>';
    try {
      const result = await API.post('/api/books/bulk-import', fd, { isForm: true });
      showAlert(msg, `Imported ${result.imported} row(s). ${result.results.filter(r => r.status === 'created').length} new titles created.`, 'success');
    } catch (e) { showAlert(msg, e.message); }
  });
}

// ================= Branches =================
async function loadBranches() {
  const el = document.getElementById('tab-branches');
  el.innerHTML = `
    <div class="card mb-16">
      <h4>Add a branch</h4>
      <div class="field-row">
        <div><label>Name</label><input id="branch-name"></div>
        <div><label>Address</label><input id="branch-address"></div>
      </div>
      <button id="add-branch-btn">Add branch</button>
      <div id="branch-msg" class="mt-16"></div>
    </div>
    <div id="branch-list" class="grid"></div>
  `;
  document.getElementById('add-branch-btn').addEventListener('click', async () => {
    const msg = document.getElementById('branch-msg');
    const name = document.getElementById('branch-name').value.trim();
    const address = document.getElementById('branch-address').value.trim();
    if (!name) { showAlert(msg, 'Name is required.'); return; }
    try {
      await API.post('/api/branches', { name, address });
      branchCache = [];
      document.getElementById('branch-name').value = '';
      document.getElementById('branch-address').value = '';
      showAlert(msg, 'Branch added.', 'success');
      renderBranchList();
    } catch (e) { showAlert(msg, e.message); }
  });
  renderBranchList();
}
async function renderBranchList() {
  branchCache = [];
  const branches = await ensureBranches();
  document.getElementById('branch-list').innerHTML = branches.map(b => `
    <div class="card"><strong>${escapeHtml(b.name)}</strong><p class="text-muted">${escapeHtml(b.address || '')}</p></div>
  `).join('') || '<p class="text-muted">No branches yet.</p>';
}

// ================= Fines =================
async function loadAdminFines() {
  const el = document.getElementById('tab-fines');
  const { fines } = await API.get('/api/fines');
  el.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Book</th><th>Member</th><th>Amount</th><th>Status</th><th></th></tr></thead>
    <tbody>${fines.map(f => `
      <tr>
        <td>${escapeHtml(f.title)}</td>
        <td>${escapeHtml(f.member_name)} <span class="text-muted">(${escapeHtml(f.member_email)})</span></td>
        <td>${money(f.fine_amount)}</td>
        <td>${f.fine_paid ? '<span class="badge badge-available">Paid</span>' : '<span class="badge badge-unavailable">Unpaid</span>'}</td>
        <td>${f.fine_paid ? '' : `<button class="btn-sm settle-btn" data-id="${f.loan_id}">Mark paid (cash)</button>`}</td>
      </tr>`).join('') || '<tr><td colspan="5" class="text-muted">No fines on record.</td></tr>'}</tbody>
  </table></div>`;
  el.querySelectorAll('.settle-btn').forEach(btn => btn.addEventListener('click', async () => {
    await API.post(`/api/fines/${btn.dataset.id}/settle`, {});
    loadAdminFines();
  }));
}

// ================= Reservations =================
async function loadAdminReservations() {
  const el = document.getElementById('tab-reservations');
  const { reservations } = await API.get('/api/reservations');
  el.innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Book</th><th>Member</th><th>Reserved</th><th>Status</th></tr></thead>
    <tbody>${reservations.map(r => `
      <tr>
        <td>${escapeHtml(r.title)}</td>
        <td>${escapeHtml(r.member_name)}</td>
        <td>${formatDate(r.reserved_at)}</td>
        <td><span class="badge badge-neutral">${escapeHtml(r.status)}</span></td>
      </tr>`).join('') || '<tr><td colspan="4" class="text-muted">No reservations.</td></tr>'}</tbody>
  </table></div>`;
}

// ================= Analytics =================
let charts = [];
async function loadAnalytics() {
  const el = document.getElementById('tab-analytics');
  charts.forEach(c => c.destroy());
  charts = [];
  el.innerHTML = `<p class="text-muted">Loading…</p>`;
  const data = await API.get('/api/analytics/dashboard');
  const s = data.summary;
  el.innerHTML = `
    <div class="stat-grid mb-24">
      <div class="stat-card"><div class="stat-value">${s.totalBooks}</div><div class="stat-label">Titles</div></div>
      <div class="stat-card"><div class="stat-value">${s.availableCopies}/${s.totalCopies}</div><div class="stat-label">Copies available</div></div>
      <div class="stat-card"><div class="stat-value">${s.totalMembers}</div><div class="stat-label">Members</div></div>
      <div class="stat-card"><div class="stat-value">${s.activeLoans}</div><div class="stat-label">Active loans</div></div>
      <div class="stat-card"><div class="stat-value text-danger">${s.overdueLoans}</div><div class="stat-label">Overdue</div></div>
      <div class="stat-card"><div class="stat-value">${money(s.totalRevenue)}</div><div class="stat-label">Total revenue</div></div>
    </div>
    <div class="grid" style="grid-template-columns: 1fr 1fr;">
      <div class="card"><h4>Loans per month</h4><canvas id="chart-loans"></canvas></div>
      <div class="card"><h4>Inventory by branch</h4><canvas id="chart-inventory"></canvas></div>
      <div class="card"><h4>Genre distribution</h4><canvas id="chart-genre"></canvas></div>
      <div class="card">
        <h4>Most borrowed books</h4>
        <ol>${data.mostBorrowed.map(b => `<li>${escapeHtml(b.title)} — ${b.borrow_count} loans</li>`).join('') || '<li class="text-muted">No data yet</li>'}</ol>
        <h4 class="mt-16">Most active members</h4>
        <ol>${data.mostActiveMembers.map(m => `<li>${escapeHtml(m.name)} — ${m.loan_count} loans</li>`).join('') || '<li class="text-muted">No data yet</li>'}</ol>
      </div>
    </div>
  `;

  const inkColor = '#1B2A4A', brassColor = '#B08D57';
  charts.push(new Chart(document.getElementById('chart-loans'), {
    type: 'line',
    data: { labels: data.loansByMonth.map(r => r.month), datasets: [{ label: 'Loans', data: data.loansByMonth.map(r => r.count), borderColor: inkColor, backgroundColor: 'rgba(27,42,74,0.1)', fill: true, tension: 0.3 }] },
    options: { plugins: { legend: { display: false } } },
  }));
  charts.push(new Chart(document.getElementById('chart-inventory'), {
    type: 'bar',
    data: { labels: data.inventoryByBranch.map(r => r.branch), datasets: [
      { label: 'Available', data: data.inventoryByBranch.map(r => r.available), backgroundColor: brassColor },
      { label: 'Total', data: data.inventoryByBranch.map(r => r.total_copies), backgroundColor: inkColor },
    ] },
  }));
  charts.push(new Chart(document.getElementById('chart-genre'), {
    type: 'doughnut',
    data: { labels: data.genreDistribution.map(r => r.genre), datasets: [{ data: data.genreDistribution.map(r => r.count), backgroundColor: ['#1B2A4A', '#B08D57', '#3F6B4F', '#8C3B3B', '#6B655A', '#4A6FA5', '#C9A66B'] }] },
  }));
}

// ================= Staff / role management (admin only) =================
async function loadStaff() {
  if (me.role !== 'admin') return;
  const el = document.getElementById('tab-staff');
  const branches = await ensureBranches();
  el.innerHTML = `
    <div class="card">
      <h4>Create a librarian or admin account</h4>
      <div class="field-row">
        <div><label>Name</label><input id="staff-name"></div>
        <div><label>Email</label><input id="staff-email" type="email"></div>
        <div><label>Password</label><input id="staff-password" type="password"></div>
      </div>
      <div class="field-row">
        <div><label>Role</label><select id="staff-role"><option value="librarian">Librarian</option><option value="admin">Admin</option></select></div>
        <div><label>Branch</label><select id="staff-branch"><option value="">—</option>${branches.map(b => `<option value="${b.id}">${escapeHtml(b.name)}</option>`).join('')}</select></div>
      </div>
      <button id="create-staff-btn">Create account</button>
      <div id="staff-msg" class="mt-16"></div>
    </div>
  `;
  document.getElementById('create-staff-btn').addEventListener('click', async () => {
    const msg = document.getElementById('staff-msg');
    try {
      await API.post('/api/auth/create-staff', {
        name: document.getElementById('staff-name').value,
        email: document.getElementById('staff-email').value,
        password: document.getElementById('staff-password').value,
        role: document.getElementById('staff-role').value,
        branch_id: document.getElementById('staff-branch').value || null,
      });
      showAlert(msg, 'Staff account created.', 'success');
    } catch (e) { showAlert(msg, e.message); }
  });
}

loadCirculation();
