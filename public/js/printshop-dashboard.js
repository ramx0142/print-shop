Auth.requireRole('printshop', '/printshop-login.html');
document.getElementById('who').textContent = Auth.name();
document.getElementById('logout-btn').addEventListener('click', () => { Auth.clear(); window.location.href = '/'; });
document.getElementById('refresh-btn').addEventListener('click', loadOrders);

// --- Settings panel ---
const settingsPanel = document.getElementById('settings-panel');
document.getElementById('settings-toggle').addEventListener('click', async () => {
  const open = settingsPanel.style.display !== 'none';
  if (open) { settingsPanel.style.display = 'none'; return; }
  await loadProfile();
  settingsPanel.style.display = 'block';
  settingsPanel.scrollIntoView({ behavior: 'smooth' });
});

async function loadProfile() {
  try {
    const me = await api('/me');
    document.getElementById('shop_name').value = me.shop_name || '';
    document.getElementById('upi_id').value = me.upi_id || '';
    document.getElementById('rate_bw').value = me.rate_bw;
    document.getElementById('rate_color').value = me.rate_color;
  } catch (err) {
    showAlert(document.getElementById('settings-alert'), err.message);
  }
}

document.getElementById('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const alertBox = document.getElementById('settings-alert');
  alertBox.innerHTML = '';
  try {
    await api('/me', {
      method: 'PUT',
      body: {
        shop_name: document.getElementById('shop_name').value.trim(),
        upi_id: document.getElementById('upi_id').value.trim(),
        rate_bw: document.getElementById('rate_bw').value,
        rate_color: document.getElementById('rate_color').value
      }
    });
    showAlert(alertBox, 'Settings saved.', 'success');
  } catch (err) {
    showAlert(alertBox, err.message);
  }
});

// --- Orders ---
// 'pending_payment' has no shop action when using Razorpay — the webhook flips it to
// 'payment_claimed' automatically. In manual mode the shop can also set it by hand below.
const NEXT_STEP = {
  pending_payment: { status: 'payment_claimed', label: 'Mark payment received' },
  payment_claimed: { status: 'printing', label: 'Start printing' },
  printing: { status: 'ready', label: 'Mark ready for pickup' },
  ready: { status: 'completed', label: 'Mark completed' }
};

async function loadOrders() {
  const list = document.getElementById('orders-list');
  try {
    const orders = await api('/orders');
    if (orders.length === 0) {
      list.innerHTML = `<div class="empty-state">No jobs yet — orders will show up here as soon as a customer sends one.</div>`;
      return;
    }
    list.innerHTML = orders.map(renderTicket).join('');

    orders.forEach(o => {
      const nextBtn = document.getElementById(`next-btn-${o.id}`);
      if (nextBtn) nextBtn.addEventListener('click', () => updateStatus(o.id, NEXT_STEP[o.status].status));
      const cancelBtn = document.getElementById(`cancel-btn-${o.id}`);
      if (cancelBtn) cancelBtn.addEventListener('click', () => updateStatus(o.id, 'cancelled', true));
    });
  } catch (err) {
    showAlert(list, err.message);
  }
}

function renderTicket(o) {
  const sideLabel = o.sides === 'double' ? 'Double-sided' : 'Single-sided';
  const colorLabel = o.color_mode === 'color' ? 'Color' : 'Black & white';
  const next = NEXT_STEP[o.status];
  const cancellable = !['completed', 'cancelled'].includes(o.status);
  const files = o.files || [];

  const fileLinks = files.map(f =>
    `<a class="btn btn-small btn-ghost" href="/api/orders/${o.id}/files/${f.id}" target="_blank">${f.original_filename} (${f.pages}pg)</a>`
  ).join(' ');

  let actions = fileLinks;
  if (o.status === 'pending_payment' && o.payment_provider === 'razorpay') {
    actions += ` <span style="font-size:12px; color:var(--ink-soft); align-self:center;">Waiting for payment — updates automatically</span>`;
  } else if (next) {
    actions += ` <button class="btn-small" id="next-btn-${o.id}">${next.label}</button>`;
  }
  if (cancellable) actions += ` <button class="btn-ghost btn-small" id="cancel-btn-${o.id}">Cancel</button>`;

  return `
    <div class="ticket">
      <div class="ticket-head">
        <div>
          <div class="ticket-id">${o.order_token || '#' + o.id} · ${formatDate(o.created_at)}</div>
          <div class="ticket-title">${files.length} file${files.length === 1 ? '' : 's'} · ${o.total_pages} pages</div>
        </div>
        <div style="text-align:right;">
          <div class="ticket-amount">${formatRupees(o.amount)}</div>
          ${statusBadge(o.status)}
        </div>
      </div>
      <div class="ticket-meta">
        <span><strong>${o.customer_name}</strong></span>
        <span>${o.customer_email}</span>
        <span>${o.copies} ${o.copies > 1 ? 'copies' : 'copy'}</span>
        <span>${colorLabel}</span>
        <span>${sideLabel}</span>
        <span>${o.sheets_total} sheets total</span>
      </div>
      <div class="ticket-actions">${actions}</div>
    </div>`;
}

async function updateStatus(orderId, status, confirmFirst = false) {
  if (confirmFirst && !confirm('Cancel this order?')) return;
  try {
    await api(`/orders/${orderId}/status`, { method: 'PATCH', body: { status } });
    loadOrders();
  } catch (err) {
    alert(err.message);
  }
}

loadOrders();
setInterval(loadOrders, 15000); // pick up webhook-confirmed payments without a manual refresh
