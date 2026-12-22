// Vercel serverless entry point for the single-project deployment:
// the root vercel.json rewrites /api/* here, and BE/server.js exports
// the Express app as a stateless handler (Supabase is accessed over
// HTTPS, so no connection warm-up is needed).
module.exports = require('../BE/server');
