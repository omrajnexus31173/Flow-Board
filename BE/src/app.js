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

// Same-origin in production (the recommended deployment serves the frontend
// and /api from one Vercel project), so CORS only needs to cover local
// development and any explicitly configured origins via CLIENT_URL
// (comma-separated). No hard-coded production domain: a stale entry here
// silently breaks every redeploy on a new domain.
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

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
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
