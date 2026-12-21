// Vercel serverless entry point used only if /api is served by this
// project's own function (see README "Production builds"). The live
// deployment proxies /api to the standalone backend instead (vercel.json).
// BE/server.js exports the Express app as a stateless handler; Supabase
// is accessed over HTTPS, so no connection warm-up is needed.
module.exports = require('../BE/server');
