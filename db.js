const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { DATA_DIR } = require('./utils/paths');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'data.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    role          TEXT NOT NULL CHECK(role IN ('user','printshop')),
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    shop_name     TEXT,              -- printshop only
    upi_id        TEXT,              -- printshop only: UPI VPA for receiving payment (manual fallback mode)
    rate_bw       REAL DEFAULT 2,    -- printshop only: price per sheet, black & white
    rate_color    REAL DEFAULT 8,    -- printshop only: price per sheet, color
    created_at    TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    order_token       TEXT UNIQUE,       -- short human-friendly reference, e.g. RG-7F3K9QZ
    user_id           INTEGER NOT NULL REFERENCES users(id),
    printshop_id      INTEGER NOT NULL REFERENCES users(id),
    total_pages       INTEGER NOT NULL,  -- sum of pages across all files in this order
    copies            INTEGER NOT NULL,
    color_mode        TEXT NOT NULL CHECK(color_mode IN ('bw','color')),
    sides             TEXT NOT NULL CHECK(sides IN ('single','double')),
    sheets_total      INTEGER NOT NULL,
    amount            REAL NOT NULL,
    status            TEXT NOT NULL DEFAULT 'pending_payment'
                      CHECK(status IN ('pending_payment','payment_claimed','printing','ready','completed','cancelled')),
    payment_provider  TEXT NOT NULL DEFAULT 'manual',  -- 'manual' (static UPI QR) or 'razorpay' (auto-confirmed via webhook)
    payment_ref       TEXT,              -- Razorpay QR Code id, when applicable
    qr_image_url      TEXT,              -- QR image for desktop scanning (manual mode only; Razorpay's page has its own)
    pay_url           TEXT,              -- tappable link: raw upi://pay… (manual) or Razorpay's hosted payment page (automatic)
    created_at        TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_files (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id          INTEGER NOT NULL REFERENCES orders(id),
    original_filename TEXT NOT NULL,
    stored_filename   TEXT NOT NULL,
    pages             INTEGER NOT NULL,
    sort_order        INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
  CREATE INDEX IF NOT EXISTS idx_orders_printshop ON orders(printshop_id);
  CREATE INDEX IF NOT EXISTS idx_order_files_order ON order_files(order_id);
`);

// Lightweight auto-migration for anyone who already ran the earlier single-file version.
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('orders', 'order_token', 'TEXT');
ensureColumn('orders', 'payment_provider', "TEXT NOT NULL DEFAULT 'manual'");
ensureColumn('orders', 'payment_ref', 'TEXT');
ensureColumn('orders', 'qr_image_url', 'TEXT');
ensureColumn('orders', 'pay_url', 'TEXT');
ensureColumn('orders', 'total_pages', 'INTEGER');

// If migrating from the old schema, backfill total_pages/order_files from the old
// single-file columns so existing orders keep working.
const oldCols = db.prepare(`PRAGMA table_info(orders)`).all().map(c => c.name);
if (oldCols.includes('pages') && oldCols.includes('original_filename')) {
  const legacyOrders = db.prepare(`SELECT * FROM orders WHERE total_pages IS NULL`).all();
  const insertFile = db.prepare(`INSERT INTO order_files (order_id, original_filename, stored_filename, pages, sort_order) VALUES (?,?,?,?,0)`);
  const updateOrder = db.prepare(`UPDATE orders SET total_pages = ? WHERE id = ?`);
  const migrate = db.transaction(() => {
    for (const o of legacyOrders) {
      insertFile.run(o.id, o.original_filename, o.stored_filename, o.pages);
      updateOrder.run(o.pages, o.id);
    }
  });
  if (legacyOrders.length) migrate();
}

db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_token ON orders(order_token) WHERE order_token IS NOT NULL;`);

module.exports = db;
