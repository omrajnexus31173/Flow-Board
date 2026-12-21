// Vercel serverless entry point for the single-project deployment.
// All /api/* requests are rewritten here (see vercel.json); the handler
// ensures the MongoDB connection, then delegates to the Express app in BE/.
module.exports = require('../BE/server');
