const QRCode = require('qrcode');

/**
 * Builds a standard UPI deep link and renders it as a QR code.
 * Used only as a fallback when Razorpay isn't configured — this kind of QR
 * has no payment callback, so the customer has to confirm payment manually.
 *
 * upi://pay?pa=<payee VPA>&pn=<payee name>&am=<amount>&cu=INR&tn=<note>
 */
async function generateUpiQr({ upiId, payeeName, amount, note }) {
  const params = new URLSearchParams({
    pa: upiId,
    pn: payeeName,
    am: Number(amount).toFixed(2),
    cu: 'INR',
    tn: note || ''
  });
  const upiString = `upi://pay?${params.toString()}`;
  const dataUrl = await QRCode.toDataURL(upiString, {
    width: 320,
    margin: 1,
    color: { dark: '#1B1B1F', light: '#FAF7F0' }
  });
  return { dataUrl, upiString };
}

module.exports = { generateUpiQr };
