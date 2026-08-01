const db = require('../db');

// No 0/O/1/I to avoid confusion when read aloud at a print shop counter.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(length = 7) {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  }
  return out;
}

// Generates a short, unique, human-friendly order reference like RG-7F3K9QZ.
function generateOrderToken() {
  for (let attempt = 0; attempt < 8; attempt++) {
    const token = `RG-${randomCode()}`;
    const existing = db.prepare('SELECT id FROM orders WHERE order_token = ?').get(token);
    if (!existing) return token;
  }
  // Astronomically unlikely, but fall back to a longer code rather than fail the order.
  return `RG-${randomCode(10)}`;
}

module.exports = { generateOrderToken };
