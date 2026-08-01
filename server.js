require('dotenv').config();
const express = require('express');
const path = require('path');

if (!process.env.JWT_SECRET) {
  console.error('Missing JWT_SECRET in .env — copy .env.example to .env and set one before starting.');
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // so req.protocol reports https correctly behind Nginx/Caddy

// Mounted BEFORE express.json(): Razorpay's webhook signature is computed over the
// exact raw request bytes, so this route needs express.raw(), not the parsed JSON body.
app.use('/api/webhooks', express.raw({ type: 'application/json' }), require('./routes/webhooks'));

app.use(express.json());

app.use('/api/auth', require('./routes/auth'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/me', require('./routes/profile'));

app.use(express.static(path.join(__dirname, 'public')));

// Any non-API route falls back to the front end (simple pages, no client router needed
// here, but this keeps direct links to e.g. /user-dashboard.html working normally too).
app.get(/^(?!\/api\/).*/, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Registro running at http://localhost:${PORT}`);
  const { isRazorpayConfigured } = require('./utils/razorpay');
  console.log(isRazorpayConfigured()
    ? 'Razorpay is configured — payments will be confirmed automatically via webhook.'
    : 'Razorpay is not configured — using manual UPI QR mode (customer marks "I\'ve paid").');
});
