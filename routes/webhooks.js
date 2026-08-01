const express = require('express');
const crypto = require('crypto');
const db = require('../db');

const router = express.Router();

/**
 * Razorpay calls this the instant a UPI Payment Link is paid, which is what
 * makes payment acceptance automatic (no manual "I've paid" click needed).
 *
 * Mounted with express.raw() in server.js — signature verification needs the
 * exact raw bytes Razorpay signed, before any JSON re-serialization.
 *
 * Configure in the Razorpay dashboard: Settings → Webhooks → Add new webhook
 *   URL:    https://yourdomain.com/api/webhooks/razorpay
 *   Events: payment_link.paid
 *   Secret: must match RAZORPAY_WEBHOOK_SECRET in your .env
 */
router.post('/razorpay', (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('RAZORPAY_WEBHOOK_SECRET is not set — refusing webhook');
    return res.status(500).send('Webhook not configured');
  }

  const signature = req.headers['x-razorpay-signature'];
  const expected = crypto.createHmac('sha256', secret).update(req.body).digest('hex');
  if (!signature || expected !== signature) {
    return res.status(400).send('Invalid signature');
  }

  let event;
  try {
    event = JSON.parse(req.body.toString('utf8'));
  } catch (err) {
    return res.status(400).send('Malformed payload');
  }

  // Acknowledge immediately — Razorpay retries on non-2xx or timeout, and we
  // don't want a slow DB write to look like a failed delivery.
  res.status(200).json({ ok: true });

  if (event.event !== 'payment_link.paid') return;

  try {
    const linkEntity = event.payload && event.payload.payment_link && event.payload.payment_link.entity;
    const paymentEntity = event.payload && event.payload.payment && event.payload.payment.entity;
    if (!linkEntity) return;

    const order = db.prepare('SELECT * FROM orders WHERE payment_ref = ?').get(linkEntity.id);
    if (!order) return;

    // Idempotent: only act the first time. Duplicate/retry deliveries no-op here.
    if (order.status !== 'pending_payment') return;

    // Fixed amount on the link guarantees the paid amount matches, but log a warning if not.
    const expectedPaise = Math.round(order.amount * 100);
    if (paymentEntity && paymentEntity.amount !== expectedPaise) {
      console.warn(`Order ${order.order_token}: paid ${paymentEntity.amount} paise, expected ${expectedPaise} paise`);
    }

    db.prepare(`UPDATE orders SET status = 'payment_claimed' WHERE id = ?`).run(order.id);
  } catch (err) {
    console.error('Error handling Razorpay webhook:', err);
  }
});

module.exports = router;
