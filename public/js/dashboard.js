renderHeader('dashboard');
if (!requireAuth()) { /* redirected */ }

const user = API.user();
document.getElementById('welcome-title').textContent = `Welcome, ${user.name.split(' ')[0]}`;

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
  loans: loadLoans,
  fines: loadFines,
  reservations: loadReservations,
  lists: loadLists,
  recommendations: loadRecommendations,
  settings: loadSettings,
};

// --- Borrowing history -----------------------------------------------------
async function loadLoans() {
  const el = document.getElementById('tab-loans');
  el.innerHTML = '<p class="text-muted">Loading…</p>';
  try {
    const { loans } = await API.get('/api/loans/my');
    if (loans.length === 0) {
      el.innerHTML = `<div class="empty-state"><h3>No borrowing history yet</h3><p>Browse the <a href="/index.html">catalog</a> to check out your first book.</p></div>`;
      return;
    }
    el.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Title</th><th>Issued</th><th>Due</th><th>Returned</th><th>Fine</th><th>Status</th></tr></thead>
      <tbody>${loans.map(l => {
        const overdue = !l.return_date && new Date(l.due_date) < new Date();
        return `<tr>
          <td><a href="/book.html?id=${l.book_id || ''}">${escapeHtml(l.title)}</a></td>
          <td>${formatDate(l.issue_date)}</td>
          <td>${formatDate(l.due_date)}</td>
          <td>${l.return_date ? formatDate(l.return_date) : '—'}</td>
          <td>${l.current_fine > 0 ? `<span class="${l.fine_paid ? 'text-success' : 'text-danger'}">${money(l.current_fine)} ${l.fine_paid ? '(paid)' : ''}</span>` : '—'}</td>
          <td>${l.return_date ? '<span class="badge badge-neutral">Returned</span>' : (overdue ? '<span class="badge badge-unavailable">Overdue</span>' : '<span class="badge badge-available">On loan</span>')}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;
  } catch (e) {
    showAlert(el, e.message);
  }
}

// --- Fines & payments --------------------------------------------------
async function loadFines() {
  const el = document.getElementById('tab-fines');
  el.innerHTML = '<p class="text-muted">Loading…</p>';
  try {
    const { fines } = await API.get('/api/fines/my');
    const unpaid = fines.filter(f => !f.fine_paid);
    el.innerHTML = `
      ${unpaid.length ? `<div class="alert alert-error">You have ${unpaid.length} unpaid fine(s) totalling ${money(unpaid.reduce((s, f) => s + f.fine_amount, 0))}.</div>` : ''}
      <div class="table-wrap"><table>
        <thead><tr><th>Book</th><th>Amount</th><th>Status</th><th></th></tr></thead>
        <tbody>${fines.length ? fines.map(f => `
          <tr>
            <td>${escapeHtml(f.title)}</td>
            <td>${money(f.fine_amount)}</td>
            <td>${f.fine_paid ? '<span class="badge badge-available">Paid</span>' : '<span class="badge badge-unavailable">Unpaid</span>'}</td>
            <td>${f.fine_paid ? '' : `<button class="btn-sm btn-accent pay-fine-btn" data-loan="${f.loan_id}" data-amount="${f.fine_amount}" data-title="${escapeHtml(f.title)}">Pay now</button>`}</td>
          </tr>`).join('') : '<tr><td colspan="4" class="text-muted">No fines on record.</td></tr>'}
        </tbody>
      </table></div>
    `;
    el.querySelectorAll('.pay-fine-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        Payments.open({
          type: 'fine',
          amount: Number(btn.dataset.amount),
          reference_id: Number(btn.dataset.loan),
          description: `Overdue fine: ${btn.dataset.title}`,
          onSuccess: loadFines,
        });
      });
    });
  } catch (e) { showAlert(el, e.message); }
}

// --- Reservations --------------------------------------------------------
async function loadReservations() {
  const el = document.getElementById('tab-reservations');
  el.innerHTML = '<p class="text-muted">Loading…</p>';
  try {
    const { reservations } = await API.get('/api/reservations/my');
    if (reservations.length === 0) {
      el.innerHTML = `<div class="empty-state"><h3>No active reservations</h3></div>`;
      return;
    }
    el.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Book</th><th>Reserved on</th><th>Status</th><th></th></tr></thead>
      <tbody>${reservations.map(r => `
        <tr>
          <td><a href="/book.html?id=${r.book_id}">${escapeHtml(r.title)}</a></td>
          <td>${formatDate(r.reserved_at)}</td>
          <td><span class="badge badge-neutral">${escapeHtml(r.status)}</span></td>
          <td>${r.status === 'pending' ? `<button class="btn-sm btn-outline cancel-res" data-id="${r.id}">Cancel</button>` : ''}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;
    el.querySelectorAll('.cancel-res').forEach(btn => btn.addEventListener('click', async () => {
      await API.del(`/api/reservations/${btn.dataset.id}`);
      loadReservations();
    }));
  } catch (e) { showAlert(el, e.message); }
}

// --- Reading lists --------------------------------------------------------
async function loadLists() {
  const el = document.getElementById('tab-lists');
  el.innerHTML = '<p class="text-muted">Loading…</p>';
  try {
    const { lists } = await API.get('/api/reading-lists/my');
    el.innerHTML = `
      <div class="flex gap-8 mb-16">
        <input id="new-list-name" placeholder="New reading list name" style="margin-bottom:0;max-width:280px;">
        <button id="new-list-btn">Create list</button>
      </div>
      <div class="grid">
        ${lists.map(l => `
          <div class="card">
            <div class="flex-between mb-8">
              <strong>${escapeHtml(l.name)}</strong>
              <label style="display:flex;align-items:center;gap:4px;font-weight:400;font-size:0.8rem;margin:0;">
                <input type="checkbox" class="public-toggle" data-id="${l.id}" ${l.is_public ? 'checked' : ''} style="width:auto;margin:0;"> Public
              </label>
            </div>
            ${l.is_public ? `<p class="text-muted" style="font-size:0.78rem;">Shareable link: <a href="/reading-list.html?id=${l.id}" target="_blank">/reading-list.html?id=${l.id}</a></p>` : ''}
            <ul style="padding-left:18px; margin:8px 0;">
              ${l.books.map(b => `<li><a href="/book.html?id=${b.id}">${escapeHtml(b.title)}</a></li>`).join('') || '<li class="text-muted">No books yet</li>'}
            </ul>
            <button class="btn-sm btn-danger delete-list" data-id="${l.id}">Delete list</button>
          </div>
        `).join('') || '<p class="text-muted">No reading lists yet. Create one to start curating.</p>'}
      </div>
    `;
    document.getElementById('new-list-btn').addEventListener('click', async () => {
      const name = document.getElementById('new-list-name').value.trim();
      if (!name) return;
      await API.post('/api/reading-lists', { name });
      loadLists();
    });
    el.querySelectorAll('.public-toggle').forEach(cb => cb.addEventListener('change', async () => {
      await API.put(`/api/reading-lists/${cb.dataset.id}`, { is_public: cb.checked });
      loadLists();
    }));
    el.querySelectorAll('.delete-list').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('Delete this reading list?')) return;
      await API.del(`/api/reading-lists/${btn.dataset.id}`);
      loadLists();
    }));
  } catch (e) { showAlert(el, e.message); }
}

// --- Recommendations --------------------------------------------------------
async function loadRecommendations() {
  const el = document.getElementById('tab-recommendations');
  el.innerHTML = '<p class="text-muted">Loading…</p>';
  try {
    const { recommendations, strategy } = await API.get('/api/recommendations');
    el.innerHTML = `
      <p class="text-muted mb-16">${escapeHtml(strategy)}</p>
      <div class="grid">
        ${recommendations.map(b => `
          <a class="book-card" href="/book.html?id=${b.id}">
            <div class="book-cover">${b.cover_url ? `<img src="${escapeHtml(b.cover_url)}">` : `<span>${escapeHtml(b.title)}</span>`}</div>
            <div class="book-info">
              <div class="book-title">${escapeHtml(b.title)}</div>
              <div class="book-author">${escapeHtml(b.author || '')}</div>
            </div>
          </a>`).join('') || '<p class="text-muted">No recommendations yet — borrow a few books to get personalized picks.</p>'}
      </div>
    `;
  } catch (e) { showAlert(el, e.message); }
}

// --- Payment settings (membership + saved card for auto fine deduction) ----
async function loadSettings() {
  const el = document.getElementById('tab-settings');
  const me = await API.get('/api/auth/me');
  el.innerHTML = `
    <div class="card mb-16">
      <h4>Membership</h4>
      <p class="text-muted">${me.user.membership_paid ? 'Your annual membership fee is paid.' : 'An annual membership fee keeps borrowing privileges active.'}</p>
      ${!me.user.membership_paid ? '<button id="pay-membership-btn" class="btn-accent">Pay membership fee ($25.00)</button>' : '<span class="badge badge-available">Active</span>'}
    </div>
    <div class="card">
      <h4>Automatic fine deduction</h4>
      <p class="text-muted">Save a card so overdue fines are charged automatically once the grace period ends,
        instead of accruing until you pay manually.</p>
      <button id="save-card-btn" class="btn-outline">Save a card on file</button>
      <div id="settings-msg" class="mt-16"></div>
    </div>
  `;
  const payBtn = document.getElementById('pay-membership-btn');
  if (payBtn) payBtn.addEventListener('click', () => {
    Payments.open({ type: 'membership', amount: 25, description: 'Annual membership fee', onSuccess: loadSettings });
  });
  document.getElementById('save-card-btn').addEventListener('click', saveCard);
}

async function saveCard() {
  const msg = document.getElementById('settings-msg');
  const cfg = await API.get('/api/config');
  if (!cfg.stripeEnabled) {
    showAlert(msg, 'Saved cards require Stripe to be configured (auto fine deduction uses Stripe).', 'info');
    return;
  }
  await new Promise((resolve, reject) => {
    if (document.querySelector('script[src="https://js.stripe.com/v3/"]')) return resolve();
    const s = document.createElement('script');
    s.src = 'https://js.stripe.com/v3/'; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
  const stripe = Stripe(cfg.stripePublishableKey);
  msg.innerHTML = `
    <div id="save-card-element" class="card" style="padding:14px;"></div>
    <button id="confirm-save-card" class="mt-16">Save card</button>
    <div id="save-card-error" class="text-danger mt-8" style="font-size:0.85rem;"></div>
  `;
  const elements = stripe.elements();
  const card = elements.create('card');
  card.mount('#save-card-element');

  document.getElementById('confirm-save-card').addEventListener('click', async () => {
    // Create a SetupIntent-equivalent flow using a $0 auth via createPaymentMethod,
    // then attach it server-side.
    const { paymentMethod, error } = await stripe.createPaymentMethod({ type: 'card', card });
    if (error) { document.getElementById('save-card-error').textContent = error.message; return; }
    try {
      await API.post('/api/payments/stripe/save-method', { payment_method_id: paymentMethod.id });
      showAlert(msg, 'Card saved — overdue fines will be auto-charged after the grace period.', 'success');
    } catch (e) { showAlert(msg, e.message); }
  });
}

loadLoans();
