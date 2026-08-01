# Registro — print shop ordering platform

A customer uploads one or more PDFs and chooses copies / color / sides. They
get a UPI (GPay-compatible) QR code for the exact amount, and every order
gets a short reference token (e.g. `RG-7F3K9QZ`). The print shop logs in
separately, sees the job with all its files and options, and moves it
through printing → ready → completed.

## What's new in this version

- **Automatic payment acceptance.** Wire in Razorpay's UPI QR + webhook and
  the app confirms payment itself the instant money lands — no one has to
  click "I've paid." Without Razorpay configured, it falls back to the
  original manual mode automatically, so the app keeps working either way.
- **Multiple files per order.** Customers can attach several PDFs in one
  upload; each is priced individually (so double-sided sheet counts stay
  correct per document) and summed into one total.
- **Order tokens.** Every order gets a short, unique, easy-to-read code —
  useful for a customer to quote at the counter instead of a raw database id.

## Tap-to-pay on mobile + automatic confirmation

On a phone, the customer sees a **"Pay now"** button instead of just a QR
to scan with a different camera — tapping it opens GPay/PhonePe/Paytm/any
installed UPI app directly, no scanning needed. The QR is still shown as a
secondary option, for paying from a different device.

- **Manual mode** (no Razorpay configured): "Pay now" is a plain
  `upi://pay?...` deep link — this is a standard, universally supported way
  to hand off to a UPI app, and works with any UPI ID, no gateway required.
  There's no payment callback though, so the customer still taps "I've
  paid" and the shop should confirm the money actually arrived.
- **Automatic mode** (Razorpay configured): "Pay now" opens a Razorpay
  **UPI Payment Link** — a hosted page that shows the same tap-to-pay
  buttons on mobile and a QR on desktop, and notifies your server via
  webhook the instant it's paid. No manual click needed at all; the order
  updates itself while the customer's screen polls for the change.

**Setup for automatic mode (optional but recommended):**
1. Create a Razorpay account and grab your API Key ID/Secret from
   **Settings → API Keys**.
2. In `.env`, set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. In the Razorpay dashboard, go to **Settings → Webhooks → Add new webhook**:
   - URL: `https://yourdomain.com/api/webhooks/razorpay` (must be a real,
     publicly reachable HTTPS URL — use [ngrok](https://ngrok.com) while
     testing locally)
   - Active events: `payment_link.paid`
   - Set a webhook secret, and put the same value in `.env` as
     `RAZORPAY_WEBHOOK_SECRET`
4. Restart the server. The startup log tells you which mode is active.

**Important Razorpay-side limitation:** UPI Payment Links only work with
**Live Mode** keys — Razorpay's test keys will return an error for this
specific feature. You'll need a Live Mode Razorpay account (which requires
their standard KYC/activation) to actually use automatic confirmation;
until then, the app runs fine in manual mode.

**Without the three Razorpay variables set**, orders use the plain UPI deep
link + QR, and the customer taps "I've paid" themselves — the print shop
should double-check the money actually arrived before printing.

## Multiple files per order

The upload form now accepts any number of PDFs at once. Each file is parsed
for its own page count and priced separately using the same copies/color/
sides settings, then summed into a single order and a single QR/amount.
Files are treated as separate physical documents — for example, a 3-page
file printed double-sided is 2 sheets, not merged with other files' odd
pages.

## Order tokens

Every order gets an id like `RG-7F3K9QZ` (no ambiguous characters like `0`,
`O`, `1`, `I`), generated in `utils/token.js` and shown throughout both
dashboards instead of the raw numeric id. Handy for a customer to read out
at a counter.

## Running it locally

Requires Node.js 18+.

```bash
cd printshop-app
npm install
cp .env.example .env
# open .env and set JWT_SECRET to a long random string, e.g.:
# node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
# (optionally) set RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET / RAZORPAY_WEBHOOK_SECRET

npm start
# → Registro running at http://localhost:3000
```

Open `http://localhost:3000`, register a print shop account first (so
there's a shop for customers to choose), then register a customer account
in a separate browser/incognito window to try the full flow.

## Hosting it online for free (Fly.io)

This app needs somewhere its SQLite file and uploaded PDFs actually stick
around between deploys/restarts. Most "free Node hosting" (Render's free
tier, Vercel, Netlify, Glitch) either sleeps and wipes its disk, or has no
real filesystem at all. **Fly.io** is the one that gives you a real,
persistent volume for free, so that's what these steps use.

**What you get for free:** enough for a small shop — 3 shared VMs and 3GB
of persistent storage, an automatic `https://yourapp.fly.dev` URL with a
valid TLS certificate (which the Razorpay webhook needs), no credit card
tricks required to stay in the free allowance for an app this size.

**Steps:**

1. **Install the Fly CLI.**
   Windows (PowerShell): `iwr https://fly.io/install.ps1 -useb | iex`
   Mac/Linux: `curl -L https://fly.io/install.sh | sh`

2. **Sign up / log in:**
   ```
   fly auth signup
   ```
   (or `fly auth login` if you already have an account)

3. **From inside the `printshop-app` folder, launch the app:**
   ```
   fly launch
   ```
   It'll detect the `Dockerfile` automatically. Answer the prompts:
   - App name: pick anything unique, or let it generate one
   - Region: pick the one closest to you/your customers
   - "Would you like to set up a Postgres database?" → **No**
   - "Would you like to set up an Upstash Redis database?" → **No**
   - "Would you like to deploy now?" → **No** (we need to add a volume first)

4. **Create a persistent volume** for the database + uploaded PDFs:
   ```
   fly volumes create data --size 1 --region <same region you picked>
   ```
   (1GB is plenty to start; you have up to 3GB free)

5. **Open the `fly.toml`** file that `fly launch` created, and add a
   `[mounts]` section plus the `DATA_DIR` env var so the app actually uses
   that volume:
   ```toml
   [mounts]
     source = "data"
     destination = "/data"

   [env]
     PORT = "3000"
     DATA_DIR = "/data"
   ```

6. **Set your secrets** (these become environment variables, kept out of
   the image):
   ```
   fly secrets set JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(48).toString('hex'))")
   fly secrets set RAZORPAY_KEY_ID=your_key_id
   fly secrets set RAZORPAY_KEY_SECRET=your_key_secret
   fly secrets set RAZORPAY_WEBHOOK_SECRET=your_webhook_secret
   ```
   (skip the three Razorpay ones if you're running in manual mode for now)

7. **Deploy:**
   ```
   fly deploy
   ```

8. **Visit your app:**
   ```
   fly open
   ```
   or just go to `https://<your-app-name>.fly.dev` in a browser.

9. **If using Razorpay**, update the webhook URL in the Razorpay dashboard
   to `https://<your-app-name>.fly.dev/api/webhooks/razorpay`.

**Redeploying later** (after code changes): just run `fly deploy` again
from the project folder — the volume, database, and uploaded files are
untouched by a redeploy.

**Free alternative with less setup, but ephemeral storage:** Render's free
Web Service tier is genuinely one-click from GitHub and needs no CLI, but
its free tier has no persistent disk — `data.db` and `uploads/` reset
every time the service restarts or you redeploy (and it sleeps after 15
minutes of inactivity, so the first request after a while is slow). Fine
for showing someone a demo link; not fine for real orders. If you want
that convenience *and* real persistence, Render's paid plan (from ~$7/mo)
adds a persistent disk — otherwise Fly.io above is the free option that
actually keeps your data.

## Deploying to your own server

1. Copy the whole `printshop-app` folder to your server.
2. `npm install --production`
3. Create `.env` with a real `JWT_SECRET` and (optionally) `PORT` and the
   Razorpay variables.
4. Run it with a process manager so it restarts on crash/reboot, e.g.:
   ```bash
   npm install -g pm2
   pm2 start server.js --name registro
   pm2 save
   ```
5. Put a reverse proxy (Nginx/Caddy) in front for HTTPS. This is required
   for the Razorpay webhook to work at all, and is good practice regardless
   since you're handling passwords and uploaded documents.
6. The SQLite file `data.db` and the `uploads/` folder are your data —
   back them up. If you outgrow SQLite (many concurrent shops/orders),
   swapping `db.js` for Postgres is the only file that needs to change,
   since everything else uses simple SQL through `db.prepare(...)`.

## Project structure

```
printshop-app/
├── server.js                 # Express app entry point
├── db.js                     # SQLite connection + schema (+ light auto-migration)
├── middleware/auth.js         # JWT auth + role guard
├── utils/pricing.js           # per-file sheets/amount calculation
├── utils/qrcode.js            # manual-mode static UPI QR (fallback)
├── utils/razorpay.js          # Razorpay UPI Payment Link creation (automatic mode)
├── utils/token.js             # short order token generator
├── routes/auth.js             # register/login
├── routes/orders.js           # multi-file upload, list, status, downloads, QR
├── routes/webhooks.js         # Razorpay webhook → automatic payment confirmation
├── routes/profile.js          # print shop settings (UPI ID, rates)
├── uploads/                    # uploaded PDFs (created automatically)
└── public/                     # front end (static HTML/CSS/JS, no build step)
    ├── index.html
    ├── user-login.html / user-register.html / user-dashboard.html
    ├── printshop-login.html / printshop-register.html / printshop-dashboard.html
    ├── css/style.css
    └── js/api.js, user-dashboard.js, printshop-dashboard.js
```

## Adjusting pricing

Each print shop sets its own `rate_bw` and `rate_color` (price per sheet)
from **Shop settings** on their dashboard. The formula, in
`utils/pricing.js`, applied per file:

```
sheetsPerCopy = sides === 'double' ? ceil(pages / 2) : pages
sheetsTotal   = sheetsPerCopy × copies
amount        = sheetsTotal × (color ? rate_color : rate_bw)
```

An order's total is the sum of this across every file attached to it.

## Known limitations (worth knowing before going live)

- Without Razorpay configured, payment confirmation is manual/trust-based.
- No email verification or password-reset flow.
- One shop's rates apply to every job sent to them; there's no per-paper-size
  (A4 vs A3) distinction yet — extend the `orders`/pricing logic if needed.
- Uploaded PDFs are kept on local disk indefinitely; add a cleanup job if
  storage is a concern.
- The Razorpay webhook route trusts any request with a valid signature for
  the configured secret — keep `RAZORPAY_WEBHOOK_SECRET` private.
