const app = require('./src/app');
const connectDB = require('./src/db/db');
const mongoose = require('mongoose');
const port = process.env.PORT || 5001;

let connectionPromise;

// Cache the in-flight connection across warm serverless invocations so
// concurrent requests share one Mongo connection attempt.
async function ensureDatabaseConnection() {
    if (mongoose.connection.readyState === 1) return;
    if (!connectionPromise) connectionPromise = connectDB();
    try {
        await connectionPromise;
    } catch (error) {
        connectionPromise = null;
        throw error;
    }
}

async function handler(req, res) {
    if (req.url?.split('?')[0] === '/api/health') {
        return app(req, res);
    }

    try {
        await ensureDatabaseConnection();
        return app(req, res);
    } catch (error) {
        console.error('Database connection unavailable:', error.message);
        // Use raw ServerResponse APIs here: this handler also runs on
        // Vercel's Node runtime / plain http, where Express's res.status()
        // helper may not exist — calling it would crash instead of replying.
        res.writeHead(503, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: 'Database unavailable. Please check the backend database connection (MONGO_URI).' }));
    }
}

if (require.main === module) {
    // Local development: fail fast with a clear message if the database is
    // unreachable, rather than listening and buffering every request.
    connectDB()
        .then(() => app.listen(port, () => console.log(`Listening on port ${port}`)))
        .catch((error) => {
            console.error('Could not start the API:', error.message);
            process.exit(1);
        });
}

module.exports = handler;
