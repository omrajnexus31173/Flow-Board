const dotenv = require('dotenv');

dotenv.config();

const config = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    JWT_SECRET: process.env.JWT_SECRET,
};

// Names of required env vars that are missing — used to fail fast with a
// clear "server is not configured" 503 instead of mysterious auth/DB errors.
function missingConfig() {
    return Object.entries(config)
        .filter(([, value]) => !value)
        .map(([key]) => key);
}

module.exports = { ...config, missingConfig };
