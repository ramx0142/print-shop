const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pdfParse = require('pdf-parse');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { calculateOrder } = require('../utils/pricing');
const { generateUpiQr } = require('../utils/qrcode');
const { isRazorpayConfigured, createUpiPaymentLink } = require('../utils/razorpay');
const { generateOrderToken } = require('../utils/token');
const { DATA_DIR } = require('../utils/paths');

const router = express.Router();

const uploadDir = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + '.pdf');
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 30 * 1024 * 1024, files: 20 }, // 30MB per file, up to 20 files
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== 'application/pdf') {
      return cb(new Error('Only PDF files are accepted'));
    }
    cb(null, true);
  }
});

function canSeeOrder(order, user) {
  if (user.role === 'user') return order.user_id === user.id;
  if (user.role === 'printshop') return order.printshop_id === user.id;
  return false;
}

function attachFiles(orders) {
  if (!orders.length) return orders;
  const ids = orders.map(o => o.id);
  const placeholders = ids.map(() => '?').join(',');
  const files = db.prepare(
    `SELECT * FROM order_files WHERE order_id IN (${placeholders}) ORDER BY order_id, sort_order`
  ).all(...ids);
  const byOrder = {};
  files.forEach(f => { (byOrder[f.order_id] = byOrder[f.order_id] || []).push(f); });
  orders.forEach(o => { o.files = byOrder[o.id] || []; });
  return orders;
}

// List print shops a customer can send a job to.
router.get('/printshops', auth, (req, res) => {
  const shops = db.prepare(`
    SELECT id, name, shop_name, rate_bw, rate_color FROM users WHERE role = 'printshop' ORDER BY shop_name
  `).all();
  res.json(shops);
});

// Create an order: upload one or more PDFs + print options, get back the price and a payment QR.
router.post('/', auth, requireRole('user'), (req, res) => {
  upload.array('files', 20)(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });

    const cleanup = () => {
      (req.files || []).forEach(f => { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); });
    };

    try {
      const { printshop_id, copies, color_mode, sides } = req.body;

      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ error: 'Please attach at least one PDF file' });
      }
      if (!printshop_id || !copies || !color_mode || !sides) {
        cleanup();
        return res.status(400).json({ error: 'Missing print options' });
      }
      if (!['bw', 'color'].includes(color_mode) || !['single', 'double'].includes(sides)) {
        cleanup();
        return res.status(400).json({ error: 'Invalid print options' });
      }
      const copiesNum = parseInt(copies, 10);
      if (!Number.isInteger(copiesNum) || copiesNum < 1 || copiesNum > 500) {
        cleanup();
        return res.status(400).json({ error: 'Copies must be between 1 and 500' });
      }

      const shop = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'printshop'`).get(printshop_id);
      if (!shop) {
        cleanup();
        return res.status(400).json({ error: 'Selected print shop was not found' });
      }

      // Read pages for every file. Each file is treated as its own physical document
      // (double-sided sheets are counted per file, not lumped across files).
      const fileRecords = [];
      let totalPages = 0;
      let totalSheets = 0;
      for (const file of req.files) {
        let pages;
        try {
          const dataBuffer = fs.readFileSync(file.path);
          const parsed = await pdfParse(dataBuffer);
          pages = parsed.numpages;
        } catch (parseErr) {
          cleanup();
          return res.status(400).json({ error: `Could not read "${file.originalname}". It may be corrupted or password-protected.` });
        }
        if (!pages || pages < 1) {
          cleanup();
          return res.status(400).json({ error: `Could not detect any pages in "${file.originalname}"` });
        }
        const { sheetsTotal } = calculateOrder({
          pages, copies: copiesNum, color_mode, sides,
          rate_bw: shop.rate_bw, rate_color: shop.rate_color
        });
        totalPages += pages;
        totalSheets += sheetsTotal;
        fileRecords.push({ original_filename: file.originalname, stored_filename: file.filename, pages });
      }

      const rate = color_mode === 'color' ? shop.rate_color : shop.rate_bw;
      const amount = Math.round(totalSheets * rate * 100) / 100;
      const orderToken = generateOrderToken();

      const insertOrder = db.prepare(`
        INSERT INTO orders
          (order_token, user_id, printshop_id, total_pages, copies, color_mode, sides, sheets_total, amount, status, payment_provider)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', 'manual')
      `);
      const info = insertOrder.run(
        orderToken, req.user.id, shop.id, totalPages, copiesNum, color_mode, sides, totalSheets, amount
      );
      const orderId = info.lastInsertRowid;

      const insertFile = db.prepare(`
        INSERT INTO order_files (order_id, original_filename, stored_filename, pages, sort_order) VALUES (?,?,?,?,?)
      `);
      fileRecords.forEach((f, i) => insertFile.run(orderId, f.original_filename, f.stored_filename, f.pages, i));

      // Try automatic payment confirmation via Razorpay first (tap-to-pay on mobile,
      // QR on desktop, confirmed by webhook). If it's not configured or the call
      // fails, fall back to a plain UPI deep link + QR the shop must confirm manually.
      let qrImageUrl = null;
      let payUrl = null;
      let paymentProvider = 'manual';

      if (isRazorpayConfigured()) {
        try {
          const callbackUrl = `${req.protocol}://${req.get('host')}/user-dashboard.html`;
          const link = await createUpiPaymentLink({
            amount, orderToken, shopName: shop.shop_name || shop.name, callbackUrl
          });
          if (link) {
            payUrl = link.short_url;
            paymentProvider = 'razorpay';
            db.prepare('UPDATE orders SET payment_provider = ?, payment_ref = ? WHERE id = ?')
              .run('razorpay', link.id, orderId);
          }
        } catch (linkErr) {
          console.error('Razorpay payment link creation failed, falling back to manual UPI QR:', linkErr.message);
        }
      }

      let upiIsPlaceholder = false;
      if (!payUrl) {
        const upiId = shop.upi_id || process.env.DEFAULT_UPI_ID || 'placeholder@upi';
        upiIsPlaceholder = !shop.upi_id;
        const { dataUrl, upiString } = await generateUpiQr({
          upiId, payeeName: shop.shop_name || shop.name, amount, note: orderToken
        });
        qrImageUrl = dataUrl;
        payUrl = upiString; // tapping this on a phone opens GPay/PhonePe/etc directly
      }

      db.prepare('UPDATE orders SET qr_image_url = ?, pay_url = ? WHERE id = ?')
        .run(qrImageUrl, payUrl, orderId);

      res.json({
        order_id: orderId,
        order_token: orderToken,
        file_count: fileRecords.length,
        total_pages: totalPages,
        sheets_total: totalSheets,
        amount,
        qr: qrImageUrl,
        pay_url: payUrl,
        payment_provider: paymentProvider,
        upi_is_placeholder: upiIsPlaceholder
      });
    } catch (e) {
      console.error(e);
      cleanup();
      res.status(500).json({ error: 'Something went wrong while creating the order' });
    }
  });
});

// List orders — customers see their own jobs, print shops see jobs sent to them.
router.get('/', auth, (req, res) => {
  let rows;
  if (req.user.role === 'user') {
    rows = db.prepare(`
      SELECT o.*, u.shop_name, u.name AS printshop_name
      FROM orders o JOIN users u ON u.id = o.printshop_id
      WHERE o.user_id = ? ORDER BY o.created_at DESC
    `).all(req.user.id);
  } else {
    rows = db.prepare(`
      SELECT o.*, u.name AS customer_name, u.email AS customer_email
      FROM orders o JOIN users u ON u.id = o.user_id
      WHERE o.printshop_id = ? ORDER BY o.created_at DESC
    `).all(req.user.id);
  }
  res.json(attachFiles(rows));
});

router.get('/:id', auth, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order || !canSeeOrder(order, req.user)) return res.status(404).json({ error: 'Order not found' });
  const [withFiles] = attachFiles([order]);
  res.json(withFiles);
});

// Lightweight endpoint the customer's browser polls while the QR modal is open,
// so an automatic (Razorpay) payment confirmation updates the screen with no click needed.
router.get('/:id/status', auth, (req, res) => {
  const order = db.prepare('SELECT id, status, user_id, printshop_id FROM orders WHERE id = ?').get(req.params.id);
  if (!order || !canSeeOrder(order, req.user)) return res.status(404).json({ error: 'Order not found' });
  res.json({ status: order.status });
});

router.get('/:id/qr', auth, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order || !canSeeOrder(order, req.user)) return res.status(404).json({ error: 'Order not found' });
  res.json({
    qr: order.qr_image_url,
    pay_url: order.pay_url,
    amount: order.amount,
    status: order.status,
    payment_provider: order.payment_provider,
    order_token: order.order_token
  });
});

router.get('/:id/files/:fileId', auth, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order || !canSeeOrder(order, req.user)) return res.status(404).json({ error: 'Order not found' });

  const file = db.prepare('SELECT * FROM order_files WHERE id = ? AND order_id = ?').get(req.params.fileId, order.id);
  if (!file) return res.status(404).json({ error: 'File not found' });

  const filePath = path.join(uploadDir, file.stored_filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File is no longer available' });
  res.download(filePath, file.original_filename);
});

// Customer confirms they've paid — only meaningful in manual mode. In Razorpay mode this
// is a no-op safety net; the webhook is what actually confirms payment automatically.
router.patch('/:id/mark-paid', auth, requireRole('user'), (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ error: 'Order not found' });
  if (order.status !== 'pending_payment') return res.status(400).json({ error: 'This order has already moved past payment' });
  db.prepare(`UPDATE orders SET status = 'payment_claimed' WHERE id = ?`).run(order.id);
  res.json({ ok: true, status: 'payment_claimed' });
});

// Customer cancels while still waiting on payment.
router.patch('/:id/cancel', auth, requireRole('user'), (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ error: 'Order not found' });
  if (order.status !== 'pending_payment') return res.status(400).json({ error: 'Only unpaid orders can be cancelled' });
  db.prepare(`UPDATE orders SET status = 'cancelled' WHERE id = ?`).run(order.id);
  res.json({ ok: true, status: 'cancelled' });
});

// Print shop moves a job forward. 'payment_claimed' can also be set here manually,
// e.g. if a customer paid by cash or the webhook hasn't arrived yet.
router.patch('/:id/status', auth, requireRole('printshop'), (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order || order.printshop_id !== req.user.id) return res.status(404).json({ error: 'Order not found' });

  const allowed = ['payment_claimed', 'printing', 'ready', 'completed', 'cancelled'];
  const { status } = req.body;
  if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid status' });

  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, order.id);
  res.json({ ok: true, status });
});

module.exports = router;
