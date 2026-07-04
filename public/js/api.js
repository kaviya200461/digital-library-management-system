// Shared API client + auth helpers used across all pages.
const API = {
  base: '',
  token() { return localStorage.getItem('dl_token'); },
  user() { try { return JSON.parse(localStorage.getItem('dl_user') || 'null'); } catch { return null; } },
  setSession(token, user) {
    localStorage.setItem('dl_token', token);
    localStorage.setItem('dl_user', JSON.stringify(user));
  },
  clearSession() {
    localStorage.removeItem('dl_token');
    localStorage.removeItem('dl_user');
  },
  isLoggedIn() { return !!this.token(); },
  hasRole(...roles) { const u = this.user(); return u && roles.includes(u.role); },

  async request(path, { method = 'GET', body, isForm = false } = {}) {
    const headers = {};
    if (!isForm) headers['Content-Type'] = 'application/json';
    if (this.token()) headers['Authorization'] = `Bearer ${this.token()}`;
    const resp = await fetch(this.base + path, {
      method,
      headers,
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    let data = null;
    const contentType = resp.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await resp.json().catch(() => null);
    }
    if (!resp.ok) {
      const err = new Error((data && data.error) || `Request failed (${resp.status})`);
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  },
  get(path) { return this.request(path); },
  post(path, body, opts = {}) { return this.request(path, { method: 'POST', body, ...opts }); },
  put(path, body) { return this.request(path, { method: 'PUT', body }); },
  del(path) { return this.request(path, { method: 'DELETE' }); },
};

function requireAuth(roles) {
  if (!API.isLoggedIn()) { window.location.href = '/login.html'; return false; }
  if (roles && !API.hasRole(...roles)) {
    alert("You don't have permission to view this page.");
    window.location.href = '/index.html';
    return false;
  }
  return true;
}

function showAlert(containerEl, message, type = 'error') {
  containerEl.innerHTML = `<div class="alert alert-${type}">${escapeHtml(message)}</div>`;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function money(n) { return `$${Number(n || 0).toFixed(2)}`; }

// Renders the shared site header/nav into #site-header, adapting to auth state and role.
function renderHeader(activePage) {
  const el = document.getElementById('site-header');
  if (!el) return;
  const user = API.user();
  const loggedIn = API.isLoggedIn();
  const isStaff = user && ['librarian', 'admin'].includes(user.role);

  const link = (href, label, key) =>
    `<a href="${href}" class="${activePage === key ? 'active' : ''}">${label}</a>`;

  el.innerHTML = `
    <div class="header-inner">
      <a href="/index.html" class="brand"><span class="brand-mark">&#9776;</span> Digital Library</a>
      <nav class="nav-links">
        ${link('/index.html', 'Catalog', 'catalog')}
        ${loggedIn ? link('/scan.html', 'Scan QR', 'scan') : ''}
        ${loggedIn ? link('/dashboard.html', 'My Account', 'dashboard') : ''}
        ${isStaff ? link('/admin.html', 'Admin', 'admin') : ''}
        ${loggedIn
          ? `<span class="text-muted" style="padding:8px 6px; font-size:0.85rem;">${escapeHtml(user.name)}</span><button id="logout-btn">Log out</button>`
          : `${link('/login.html', 'Log in', 'login')}<a href="/register.html" class="btn-accent" style="padding:8px 14px;border-radius:6px;">Join now</a>`
        }
      </nav>
    </div>
  `;
  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) logoutBtn.addEventListener('click', () => {
    API.clearSession();
    window.location.href = '/index.html';
  });
}
