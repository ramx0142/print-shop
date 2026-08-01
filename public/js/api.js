// Small helpers shared by every page. Plain JS, no build step needed.

const Auth = {
  save(token, role, name) {
    localStorage.setItem('token', token);
    localStorage.setItem('role', role);
    localStorage.setItem('name', name);
  },
  token() { return localStorage.getItem('token'); },
  role() { return localStorage.getItem('role'); },
  name() { return localStorage.getItem('name'); },
  clear() { localStorage.removeItem('token'); localStorage.removeItem('role'); localStorage.removeItem('name'); },
  isLoggedIn() { return !!localStorage.getItem('token'); },
  // Redirects away if not logged in as the expected role. Call at the top of protected pages.
  requireRole(role, loginPage) {
    if (!this.isLoggedIn() || this.role() !== role) {
      window.location.href = loginPage;
    }
  }
};

async function api(path, { method = 'GET', body, isForm = false } = {}) {
  const headers = {};
  const token = Auth.token();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!isForm && body) headers['Content-Type'] = 'application/json';

  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: isForm ? body : (body ? JSON.stringify(body) : undefined)
  });

  let data = null;
  try { data = await res.json(); } catch (e) { /* no body */ }

  if (!res.ok) {
    if (res.status === 401) { Auth.clear(); }
    throw new Error((data && data.error) || 'Something went wrong');
  }
  return data;
}

const STATUS_LABELS = {
  pending_payment: 'Awaiting payment',
  paid: 'Paid',
  printing: 'Printing',
  ready: 'Ready for pickup',
  completed: 'Completed',
  cancelled: 'Cancelled'
};

function statusBadge(status) {
  return `<span class="badge badge-${status}">${STATUS_LABELS[status] || status}</span>`;
}

function formatRupees(amount) {
  return '₹' + Number(amount).toFixed(2);
}

function formatDate(iso) {
  const d = new Date(iso + 'Z');
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function showAlert(container, message, type = 'error') {
  container.innerHTML = `<div class="alert alert-${type}">${message}</div>`;
}

// The registration-mark logo used across every page.
const REGMARK_SVG = `
<svg class="regmark" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg">
  <circle cx="16" cy="16" r="14" fill="none" stroke="#1B1B1F" stroke-width="1.4"/>
  <line x1="16" y1="1" x2="16" y2="10" stroke="#1B1B1F" stroke-width="1.4"/>
  <line x1="16" y1="22" x2="16" y2="31" stroke="#1B1B1F" stroke-width="1.4"/>
  <line x1="1" y1="16" x2="10" y2="16" stroke="#1B1B1F" stroke-width="1.4"/>
  <line x1="22" y1="16" x2="31" y2="16" stroke="#1B1B1F" stroke-width="1.4"/>
  <circle cx="16" cy="16" r="3.2" fill="#00AEEF"/>
  <circle cx="16" cy="16" r="3.2" fill="#EC1E63" opacity="0.55"/>
</svg>`;

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-regmark]').forEach(el => { el.innerHTML = REGMARK_SVG; });
});
