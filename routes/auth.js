const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');

const router = express.Router();

router.post('/register', (req, res) => {
  const { role, name, email, password, shop_name, upi_id, rate_bw, rate_color } = req.body;

  if (!role || !['user', 'printshop'].includes(role)) {
    return res.status(400).json({ error: 'Invalid account type' });
  }
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email and password are required' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters' });
  }
  if (role === 'printshop' && !shop_name) {
    return res.status(400).json({ error: 'Shop name is required for a print shop account' });
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) {
    return res.status(400).json({ error: 'An account with this email already exists' });
  }

  const hash = bcrypt.hashSync(password, 10);
  const stmt = db.prepare(`
    INSERT INTO users (role, name, email, password_hash, shop_name, upi_id, rate_bw, rate_color)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const info = stmt.run(
    role,
    name,
    email.toLowerCase(),
    hash,
    shop_name || null,
    upi_id || null,
    rate_bw ? Number(rate_bw) : 2,
    rate_color ? Number(rate_color) : 8
  );

  const token = jwt.sign(
    { id: info.lastInsertRowid, role, name },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
  res.json({ token, role, name });
});

router.post('/login', (req, res) => {
  const { email, password, role } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
    return res.status(400).json({ error: 'Incorrect email or password' });
  }
  // A login page is dedicated to one role; keep customers and shops from
  // accidentally logging into the wrong dashboard.
  if (role && userRow.role !== role) {
    return res.status(400).json({ error: `This email is registered as a ${userRow.role === 'printshop' ? 'print shop' : 'customer'} account` });
  }

  const token = jwt.sign(
    { id: userRow.id, role: userRow.role, name: userRow.name },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
  res.json({ token, role: userRow.role, name: userRow.name });
});

module.exports = router;
