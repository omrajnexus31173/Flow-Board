const { createClient } = require('@supabase/supabase-js');

let client = null;

// Lazily create a single service-role client. Requests are stateless HTTPS
// calls (no connection pool to exhaust in serverless), and the service-role
// key bypasses Row Level Security — it must only ever exist server-side.
function getSupabase() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase is not configured: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set.');
  }
  client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

module.exports = { getSupabase };
