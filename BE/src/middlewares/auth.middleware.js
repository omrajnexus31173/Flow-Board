const jwt = require('jsonwebtoken');
const store = require('../db/store');

async function verifyToken(req, res, next) {
    const [scheme, token, ...extra] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token || extra.length || !process.env.JWT_SECRET) {
        return res.status(401).json({ message: 'A valid bearer token is required' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (!decoded.id) return res.status(401).json({ message: 'Invalid access token' });
        if (decoded.sessionId) {
            const session = await store.getActiveSession(decoded.sessionId, decoded.id);
            if (!session) return res.status(401).json({ message: 'Session expired. Please sign in again.' });
        }
        req.user = decoded;
        next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Invalid or expired token' });
        }
        console.error('Access token verification failed:', error.message);
        return res.status(503).json({ message: 'Authentication service temporarily unavailable' });
    }
}

module.exports = { verifyToken };
