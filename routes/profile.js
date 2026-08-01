const express = require('express');
const db = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

router.get('/', auth, (req, res) => {
  const row = db.prepare(
    'SELECT id, role, name, email, shop_name, upi_id, rate_bw, rate_color FROM users WHERE id = ?'
  ).get(req.user.id);
  res.json(row);
});

// Print shops set the UPI ID that payment QR codes will point to, and their per-sheet rates.
router.put('/', auth, requireRole('printshop'), (req, res) => {
  const { shop_name, upi_id, rate_bw, rate_color } = req.body;
  if (!shop_name) return res.status(400).json({ error: 'Shop name is required' });
  db.prepare(`
    UPDATE users SET shop_name = ?, upi_id = ?, rate_bw = ?, rate_color = ? WHERE id = ?
  `).run(
    shop_name,
    upi_id || null,
    rate_bw ? Number(rate_bw) : 2,
    rate_color ? Number(rate_color) : 8,
    req.user.id
  );
  res.json({ ok: true });
});

module.exports = router;
