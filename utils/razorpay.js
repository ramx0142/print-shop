const Razorpay = require('razorpay');

let instance = null;

function isRazorpayConfigured() {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

function getClient() {
  if (!isRazorpayConfigured()) return null;
  if (!instance) {
    instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET
    });
  }
  return instance;
}

/**
 * Creates a Razorpay UPI Payment Link — a single hosted URL that Razorpay
 * itself adapts to the device: on mobile, tapping it opens a UPI app chooser
 * (GPay/PhonePe/Paytm/etc) directly; on desktop, it shows a QR to scan.
 * Either way, Razorpay calls our webhook the instant it's paid — see
 * routes/webhooks.js — so acceptance is automatic on both device types.
 *
 * Note (Razorpay-side limitation, not ours): UPI Payment Links only work in
 * Live Mode. Test API keys will get an error back from Razorpay when this
 * runs — that's expected until you switch to live keys.
 *
 * Returns null if Razorpay isn't configured, so callers can fall back to
 * a plain manual UPI link/QR instead.
 */
async function createUpiPaymentLink({ amount, orderToken, shopName, callbackUrl }) {
  const client = getClient();
  if (!client) return null;

  const link = await client.paymentLink.create({
    upi_link: true,
    amount: Math.round(Number(amount) * 100), // paise
    currency: 'INR',
    accept_partial: false,
    description: shopName ? `Order ${orderToken} — ${shopName}` : `Order ${orderToken}`,
    reference_id: orderToken,
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: { order_token: orderToken },
    callback_url: callbackUrl,
    callback_method: 'get'
  });
  return link; // { id, short_url, status, ... }
}

module.exports = { isRazorpayConfigured, createUpiPaymentLink };
