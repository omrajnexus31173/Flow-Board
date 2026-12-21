const mongoose = require('mongoose');
require('dotenv').config();

async function connectDB() {
    const uri = process.env.MONGO_URI;
    if (!uri) {
        throw new Error('MONGO_URI is not set. Add it to BE/.env locally, or to your Vercel project Environment Variables in production.');
    }
    if (mongoose.connection.readyState === 1) return mongoose.connection;
    // Fail fast (5s) instead of Mongoose's 30s default server-selection hang,
    // so a bad/missing database surfaces as a clear 503 rather than a timeout.
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 5 });
    console.log('connected to DB');
    return mongoose.connection;
}

module.exports = connectDB;
