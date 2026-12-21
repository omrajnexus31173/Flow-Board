const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const morgan = require('morgan');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { missingConfig } = require('./config/config');

const app = express();
const authRoutes = require('./routes/auth.route');
const orgRoutes = require('./routes/org.route');
const boardRoutes = require('./routes/board.route');
const cardRoutes = require('./routes/card.route');

app.disable('x-powered-by');
if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(helmet());

// CORS allowlist: local development origins plus any origins configured via
// CLIENT_URL (comma-separated, set on the BACKEND project). Two further
// cases are always safe and must not depend on env config, because the
// public frontend domain changes on every Vercel redeploy — a missing entry
// otherwise breaks every auth call with 403 "Origin is not allowed":
//   1. Same-origin requests: the browser Origin host matches the Host the
//      request was sent to (frontend + /api served by one Vercel project).
//      CORS exists to restrict *cross*-origin calls, so these pass.
//   2. This project's Vercel *preview* URLs over https:
//        https://flow-board-<deployment-hash>-<team>.vercel.app
//        https://flow-board-git-<branch>-<team>.vercel.app
//      Preview URLs are ephemeral (a new hash per deployment), so they can
//      never be enumerated in CLIENT_URL. Only those preview shapes match:
//      a bare flow-board-<name>.vercel.app (a production alias such as
//      flow-board-sable.vercel.app, or anyone else's project) is NOT
//      allowed by pattern — production domains go through the exact
//      CLIENT_URL match above. This covers the proxied deployment, where
//      the frontend domain differs from the backend deployment domain
//      (flow-board-server-main-01.vercel.app) that receives the request.
const allowedOrigins = [
  'http://127.0.0.1:3000',
  'http://localhost:3000',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  'http://127.0.0.1:3001',
  'http://localhost:3001',
  ...(process.env.CLIENT_URL || '').split(','),
]
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

const ownVercelPreviewDomain = /^https:\/\/flow-board-(?:git-[a-z0-9-]+|[a-z0-9]{6,}-[a-z0-9-]+)\.vercel\.app$/i;

function isAllowedOrigin(origin, req) {
  if (!origin) return true;
  if (allowedOrigins.includes(origin)) return true;
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = req.get('host');
  if (host && originHost === host) return true;
  return ownVercelPreviewDomain.test(origin);
}

// The cors `origin` callback does not receive the request, so build the
// middleware per request to allow the same-origin Host check above.
app.use((req, res, next) => {
  cors({
    credentials: true,
    origin(origin, callback) {
      if (isAllowedOrigin(origin, req)) return callback(null, true);
      return callback(new Error('Not allowed by CORS'));
    },
  })(req, res, next);
});
app.use(express.json({ limit: '32kb' }));
app.use(cookieParser());
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Separate limiters: credential endpoints stay strict, while token refresh
// (called automatically by the frontend whenever an access token expires)
// gets enough headroom that normal use can never lock a user out.
const credentialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts. Please try again later.' },
});
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many token refresh attempts. Please sign in again.' },
});

app.get('/api/health', (req, res) => {
  res.status(200).json({ message: 'Flow Board API is running' });
});

// Fail quickly and clearly when deployment env vars are missing, instead of
// letting auth fail silently (JWT sign/verify) or database calls error obscurely.
app.use('/api', (req, res, next) => {
  const missing = missingConfig();
  if (missing.length) {
    console.error(`Server is not configured. Missing environment variables: ${missing.join(', ')}`);
    return res.status(503).json({ message: 'Server is not configured. Please add the missing environment variables (see BE/.env.example).' });
  }
  next();
});

app.use('/api/auth/login', credentialLimiter);
app.use('/api/auth/register', credentialLimiter);
app.use('/api/auth/refresh-token', refreshLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/org', orgRoutes);
app.use('/api/board', boardRoutes);
app.use('/api/card', cardRoutes);

app.use('/api', (req, res) => res.status(404).json({ message: 'API route not found' }));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Request body must be valid JSON' });
  if (error.message === 'Not allowed by CORS') return res.status(403).json({ message: 'Origin is not allowed' });
  console.error('Unhandled API error:', error.message);
  return res.status(500).json({ message: 'An unexpected server error occurred' });
});
module.exports = app;
