import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

const COUNTRY_PRICING = {
  PH: { currency: 'PHP', amount: 150, label: 'Philippines' },
  US: { currency: 'USD', amount: 3, label: 'United States' },
  CA: { currency: 'CAD', amount: 4, label: 'Canada' },
  GB: { currency: 'GBP', amount: 2.5, label: 'United Kingdom' },
  AU: { currency: 'AUD', amount: 4.5, label: 'Australia' },
  SG: { currency: 'SGD', amount: 4, label: 'Singapore' },
  JP: { currency: 'JPY', amount: 450, label: 'Japan' },
  KR: { currency: 'KRW', amount: 4000, label: 'South Korea' },
  IN: { currency: 'INR', amount: 250, label: 'India' },
  DE: { currency: 'EUR', amount: 3, label: 'Germany' },
  FR: { currency: 'EUR', amount: 3, label: 'France' },
  ES: { currency: 'EUR', amount: 3, label: 'Spain' },
  IT: { currency: 'EUR', amount: 3, label: 'Italy' },
  NL: { currency: 'EUR', amount: 3, label: 'Netherlands' },
};

function formatPrice(amount, currency) {
  const zeroDecimal = currency === 'JPY' || currency === 'KRW' || Number.isInteger(amount);
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: zeroDecimal ? 0 : 2,
      maximumFractionDigits: zeroDecimal ? 0 : 2,
    }).format(amount);
  } catch {
    return currency + ' ' + amount;
  }
}

function detectCountryFromReq(req) {
  const hdrs = [
    req.headers['x-vercel-ip-country'],
    req.headers['cf-ipcountry'],
    req.headers['x-appengine-country'],
    req.headers['x-country-code'],
  ];
  for (const h of hdrs) {
    const code = String(h || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') return code;
  }
  return '';
}

function isAllowedSuccessOrigin(candidate, req) {
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (hostHeader && u.host === hostHeader) return true;
    if (process.env.APP_URL) {
      const appUrl = new URL(process.env.APP_URL);
      return u.origin === appUrl.origin;
    }
    return false;
  } catch {
    return false;
  }
}

app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  const blocked = [
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/firestore.rules',
    '/firebase-blueprint.json',
    '/security_spec.md',
    '/eslint.config.js',
    '/vercel.json',
    '/.env',
    '/.env.example',
  ];
  if (blocked.includes(req.path) || req.path.startsWith('/node_modules')) {
    return res.status(404).end();
  }
  next();
});

app.get('/api/pricing', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const headerCountry = detectCountryFromReq(req);
  const country = headerCountry || 'US';
  const entry = COUNTRY_PRICING[country] || { currency: 'USD', amount: 3, label: country };
  const polarConfigured = Boolean(process.env.POLAR_ACCESS_TOKEN && process.env.POLAR_PRODUCT_ID);
  const paymongoConfigured = Boolean(process.env.PAYMONGO_SECRET_KEY);
  res.json({
    country,
    detected: Boolean(headerCountry),
    isPH: country === 'PH',
    currency: entry.currency,
    amount: entry.amount,
    formatted: formatPrice(entry.amount, entry.currency),
    countryLabel: entry.label,
    polarConfigured,
    paymongoConfigured,
  });
});

app.post('/api/paymongo/checkout', async (req, res) => {
  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey) {
    return res.status(503).json({
      configured: false,
      error: 'GCash payment gateway is not configured yet. Set PAYMONGO_SECRET_KEY in server environment variables.',
    });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const customerEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 254) : '';
  const userId = typeof body.uid === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(body.uid) ? body.uid : '';
  const rawSuccess = typeof body.successUrl === 'string' ? body.successUrl.trim() : '';
  const rawCancel = typeof body.cancelUrl === 'string' ? body.cancelUrl.trim() : '';
  const fallbackBase = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const cleanBase = String(fallbackBase).replace(/\/+$/, '');
  const successUrl = rawSuccess && isAllowedSuccessOrigin(rawSuccess, req) ? rawSuccess : `${cleanBase}/?payment=success&provider=gcash`;
  const cancelUrl = rawCancel && isAllowedSuccessOrigin(rawCancel, req) ? rawCancel : `${cleanBase}/?payment=cancelled&provider=gcash`;
  const allowedMethods = new Set(['gcash', 'qrph', 'paymaya', 'grab_pay', 'card', 'dob']);
  const configuredMethods = String(process.env.PAYMONGO_PAYMENT_METHODS || 'gcash')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(s => allowedMethods.has(s));
  const paymentMethodTypes = configuredMethods.length ? configuredMethods : ['gcash'];
  const authHeader = 'Basic ' + Buffer.from(secretKey + ':').toString('base64');
  const referenceNumber = userId ? `hc_${userId.slice(0, 24)}_${Date.now().toString(36)}` : `hc_${Date.now().toString(36)}`;
  const attributes = {
    line_items: [
      {
        currency: 'PHP',
        amount: 15000,
        name: 'Holiday Card Lifetime Pass',
        quantity: 1,
        description: 'One-time payment: shareable links, unlimited cards, Holiday Card Wall, and sound.',
      },
    ],
    payment_method_types: paymentMethodTypes,
    success_url: successUrl,
    cancel_url: cancelUrl,
    reference_number: referenceNumber,
    description: 'Holiday Card Lifetime Pass',
  };
  if (customerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    attributes.billing = { email: customerEmail };
  }
  try {
    const resp = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ data: { attributes } }),
    });
    const data = await resp.json().catch(() => ({}));
    const checkoutUrl = data && data.data && data.data.attributes ? data.data.attributes.checkout_url : '';
    if (!resp.ok || !checkoutUrl || !/^https:\/\//.test(checkoutUrl)) {
      return res.status(502).json({ error: 'Could not start GCash checkout right now.' });
    }
    return res.json({ url: checkoutUrl });
  } catch (err) {
    console.error('PayMongo checkout error:', err);
    return res.status(502).json({ error: 'Could not connect to PayMongo GCash checkout.' });
  }
});

app.post('/api/polar/checkout', async (req, res) => {
  const token = process.env.POLAR_ACCESS_TOKEN;
  const productId = process.env.POLAR_PRODUCT_ID;
  if (!token || !productId) {
    return res.status(503).json({
      configured: false,
      error: 'Polar.sh checkout is not configured yet. Set POLAR_ACCESS_TOKEN and POLAR_PRODUCT_ID in server environment variables.',
    });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const customerEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 254) : '';
  const userId = typeof body.uid === 'string' && /^[a-zA-Z0-9_\-]{1,128}$/.test(body.uid) ? body.uid : '';
  const rawSuccess = typeof body.successUrl === 'string' ? body.successUrl.trim() : '';
  const fallbackBase = process.env.APP_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const successUrl = rawSuccess && isAllowedSuccessOrigin(rawSuccess, req)
    ? rawSuccess
    : `${String(fallbackBase).replace(/\/+$/, '')}/?payment=success`;
  const polarBase = process.env.POLAR_SERVER === 'sandbox' ? 'https://sandbox-api.polar.sh' : 'https://api.polar.sh';
  try {
    const payload = {
      products: [productId],
      success_url: successUrl,
      metadata: userId ? { firebase_uid: userId, plan: 'lifetime' } : { plan: 'lifetime' },
    };
    if (customerEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      payload.customer_email = customerEmail;
    }
    const resp = await fetch(`${polarBase}/v1/checkouts/`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.url) {
      return res.status(502).json({ error: 'Could not start Polar.sh checkout right now.' });
    }
    return res.json({ url: data.url });
  } catch (err) {
    console.error('Polar checkout error:', err);
    return res.status(502).json({ error: 'Could not connect to Polar.sh checkout.' });
  }
});

app.use(express.static(__dirname, { index: 'index.html' }));

app.use((req, res) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  res.status(404).end();
});

app.listen(PORT, HOST, () => {
  console.log(`Holiday card server listening on http://${HOST}:${PORT}`);
});
