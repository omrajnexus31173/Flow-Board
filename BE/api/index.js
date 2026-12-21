// Vercel serverless entry point for the standalone backend deployment
// (project Root Directory = BE/). BE/vercel.json rewrites every request
// here; BE/server.js exports the Express app as a stateless handler
// (Supabase is accessed over HTTPS, so no connection warm-up is needed).
module.exports = require('../server');
