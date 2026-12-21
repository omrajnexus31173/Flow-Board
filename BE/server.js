const app = require('./src/app');

// Supabase is accessed over HTTPS (stateless), so there is no connection to
// warm up or pool: the Express app itself is the serverless handler, and it
// also starts a listener when run directly (`node server.js` locally).
const handler = (req, res) => app(req, res);

if (require.main === module) {
    const port = process.env.PORT || 5001;
    app.listen(port, () => console.log(`Listening on port ${port}`));
}

module.exports = handler;
