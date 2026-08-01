Auth.requireRole('user', '/user-login.html');
document.getElementById('who').textContent = Auth.name();
document.getElementById('logout-btn').addEventListener('click', () => { Auth.clear(); window.location.href = '/'; });

let selectedFiles = [];

// --- Option tiles (color / sides) ---
document.querySelectorAll('#color-options .option-tile, #sides-options .option-tile').forEach(tile => {
  tile.addEventListener('click', () => {
    const group = tile.closest('.option-grid');
    group.querySelectorAll('.option-tile').forEach(t => t.classList.remove('selected'));
    tile.classList.add('selected');
    tile.querySelector('input').checked = true;
  });
});

// --- Dropzone (multiple files) ---
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('file-input');
const fileListEl = document.getElementById('file-list');
const fileSummaryEl = document.getElementById('file-summary');

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  addFiles(e.dataTransfer.files);
});
fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });

function addFiles(fileListObj) {
  const alertBox = document.getElementById('upload-alert');
  alertBox.innerHTML = '';
  Array.from(fileListObj).forEach(file => {
    if (file.type !== 'application/pdf') {
      showAlert(alertBox, `"${file.name}" isn't a PDF and was skipped`);
      return;
    }
    selectedFiles.push(file);
  });
  renderFileList();
}

function renderFileList() {
  if (selectedFiles.length === 0) {
    fileListEl.innerHTML = '';
    fileSummaryEl.textContent = '';
    return;
  }
  fileListEl.innerHTML = selectedFiles.map((f, i) => `
    <div style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; border:1px solid var(--line); border-radius:2px; margin-bottom:6px; font-size:13px;">
      <span class="mono">${f.name} (${(f.size / 1024 / 1024).toFixed(2)} MB)</span>
      <button type="button" class="link-btn" data-remove="${i}">Remove</button>
    </div>
  `).join('');
  fileSummaryEl.textContent = `${selectedFiles.length} file${selectedFiles.length > 1 ? 's' : ''} selected`;

  fileListEl.querySelectorAll('[data-remove]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedFiles.splice(Number(btn.dataset.remove), 1);
      renderFileList();
    });
  });
}

// --- Load print shops ---
async function loadPrintshops() {
  const select = document.getElementById('printshop_id');
  try {
    const shops = await api('/orders/printshops');
    if (shops.length === 0) {
      select.innerHTML = '<option value="">No print shops registered yet</option>';
      return;
    }
    select.innerHTML = shops.map(s =>
      `<option value="${s.id}">${s.shop_name} — ₹${s.rate_bw}/pg B&W, ₹${s.rate_color}/pg color</option>`
    ).join('');
  } catch (err) {
    showAlert(document.getElementById('upload-alert'), err.message);
  }
}

// --- Submit order ---
document.getElementById('upload-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const alertBox = document.getElementById('upload-alert');
  alertBox.innerHTML = '';

  if (selectedFiles.length === 0) {
    showAlert(alertBox, 'Please attach at least one PDF first');
    return;
  }

  const submitBtn = document.getElementById('submit-btn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Uploading…';

  try {
    const form = new FormData();
    selectedFiles.forEach(f => form.append('files', f));
    form.append('printshop_id', document.getElementById('printshop_id').value);
    form.append('copies', document.getElementById('copies').value);
    form.append('color_mode', document.querySelector('input[name="color_mode"]:checked').value);
    form.append('sides', document.querySelector('input[name="sides"]:checked').value);

    const result = await api('/orders', { method: 'POST', isForm: true, body: form });

    openQrModal({
      orderId: result.order_id,
      orderToken: result.order_token,
      amount: result.amount,
      qr: result.qr,
      payUrl: result.pay_url,
      paymentProvider: result.payment_provider,
      upiIsPlaceholder: result.upi_is_placeholder
    });

    // reset form
    document.getElementById('upload-form').reset();
    selectedFiles = [];
    renderFileList();
    document.querySelectorAll('.option-tile').forEach(t => t.classList.remove('selected'));
    document.querySelector('#color-options .option-tile[data-value="bw"]').classList.add('selected');
    document.querySelector('#sides-options .option-tile[data-value="single"]').classList.add('selected');

    loadOrders();
  } catch (err) {
    showAlert(alertBox, err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Upload & get payment QR';
  }
});

// --- QR modal ---
let pollTimer = null;

function openQrModal({ orderId, orderToken, amount, qr, payUrl, paymentProvider, upiIsPlaceholder }) {
  document.getElementById('modal-order-token').textContent = orderToken || ('#' + orderId);
  document.getElementById('modal-amount').textContent = formatRupees(amount);

  // The "Pay now" button is a tap-to-pay deep link: on a phone, tapping it opens
  // GPay/PhonePe/any UPI app directly (or Razorpay's adaptive page, which does
  // the same). The QR below is only for paying from a *different* device.
  const payLink = document.getElementById('modal-pay-link');
  payLink.href = payUrl || '#';

  const qrWrap = document.getElementById('modal-qr-wrap');
  const payHint = document.getElementById('modal-pay-hint');
  if (qr) {
    document.getElementById('modal-qr').src = qr;
    qrWrap.style.display = 'block';
    payHint.textContent = 'On this phone, tap Pay now above. On a computer, scan the QR below with your phone.';
  } else {
    qrWrap.style.display = 'none';
    payHint.textContent = 'Opens a secure payment page — works the same on phone or computer.';
  }

  const placeholderNotice = document.getElementById('modal-placeholder-notice');
  placeholderNotice.innerHTML = upiIsPlaceholder
    ? `<div class="notice">This shop hasn't set up their real UPI ID yet, so this won't transfer money. Check with them directly for now.</div>`
    : '';

  const paidBtn = document.getElementById('modal-paid-btn');
  const statusEl = document.getElementById('modal-status');

  if (paymentProvider === 'razorpay') {
    // Automatic mode: no button needed, we just watch the status until the
    // webhook confirms it — the moment payment lands, this updates itself.
    paidBtn.style.display = 'none';
    statusEl.innerHTML = `<span class="mono">Waiting for payment to be confirmed automatically…</span>`;
  } else {
    paidBtn.style.display = 'block';
    statusEl.innerHTML = '';
    paidBtn.onclick = async () => {
      try {
        await api(`/orders/${orderId}/mark-paid`, { method: 'PATCH' });
        closeQrModal();
        loadOrders();
      } catch (err) {
        alert(err.message);
      }
    };
  }

  document.getElementById('qr-modal').style.display = 'flex';

  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    try {
      const data = await api(`/orders/${orderId}/status`);
      if (data.status !== 'pending_payment') {
        statusEl.innerHTML = `<span style="color:var(--success); font-weight:600;">✓ Payment confirmed</span>`;
        clearInterval(pollTimer);
        loadOrders();
        setTimeout(closeQrModal, 1500);
      }
    } catch (err) {
      // transient network hiccup — keep polling silently
    }
  }, 3000);
}

function closeQrModal() {
  document.getElementById('qr-modal').style.display = 'none';
  clearInterval(pollTimer);
}
document.getElementById('modal-close-btn').addEventListener('click', closeQrModal);

// --- Orders list ---
async function loadOrders() {
  const list = document.getElementById('orders-list');
  try {
    const orders = await api('/orders');
    if (orders.length === 0) {
      list.innerHTML = `<div class="empty-state">No orders yet — upload a PDF above to send your first print job.</div>`;
      return;
    }
    list.innerHTML = orders.map(renderTicket).join('');

    orders.forEach(o => {
      const payBtn = document.getElementById(`pay-btn-${o.id}`);
      if (payBtn) payBtn.addEventListener('click', () => showQrForOrder(o.id));
      const cancelBtn = document.getElementById(`cancel-btn-${o.id}`);
      if (cancelBtn) cancelBtn.addEventListener('click', () => cancelOrder(o.id));
    });
  } catch (err) {
    showAlert(list, err.message);
  }
}

function renderTicket(o) {
  const sideLabel = o.sides === 'double' ? 'Double-sided' : 'Single-sided';
  const colorLabel = o.color_mode === 'color' ? 'Color' : 'Black & white';
  const fileNames = (o.files || []).map(f => f.original_filename).join(', ') || `${o.total_pages} pages`;
  let actions = '';
  if (o.status === 'pending_payment') {
    actions = `
      <button class="btn-small" id="pay-btn-${o.id}">Show payment QR</button>
      <button class="btn-ghost btn-small" id="cancel-btn-${o.id}">Cancel</button>`;
  }
  return `
    <div class="ticket">
      <div class="ticket-head">
        <div>
          <div class="ticket-id">${o.order_token || '#' + o.id} · ${formatDate(o.created_at)}</div>
          <div class="ticket-title">${fileNames}</div>
        </div>
        <div style="text-align:right;">
          <div class="ticket-amount">${formatRupees(o.amount)}</div>
          ${statusBadge(o.status)}
        </div>
      </div>
      <div class="ticket-meta">
        <span><strong>${o.shop_name}</strong></span>
        <span>${(o.files || []).length || 1} file${(o.files || []).length === 1 ? '' : 's'}</span>
        <span>${o.total_pages} pages</span>
        <span>${o.copies} ${o.copies > 1 ? 'copies' : 'copy'}</span>
        <span>${colorLabel}</span>
        <span>${sideLabel}</span>
        <span>${o.sheets_total} sheets total</span>
      </div>
      <div class="ticket-actions">${actions}</div>
    </div>`;
}

async function showQrForOrder(orderId) {
  try {
    const data = await api(`/orders/${orderId}/qr`);
    openQrModal({
      orderId,
      orderToken: data.order_token,
      amount: data.amount,
      qr: data.qr,
      payUrl: data.pay_url,
      paymentProvider: data.payment_provider
    });
  } catch (err) {
    alert(err.message);
  }
}

async function cancelOrder(orderId) {
  if (!confirm('Cancel this order?')) return;
  try {
    await api(`/orders/${orderId}/cancel`, { method: 'PATCH' });
    loadOrders();
  } catch (err) {
    alert(err.message);
  }
}

loadPrintshops();
loadOrders();
