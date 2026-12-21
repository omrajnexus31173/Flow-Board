/**
 * End-to-end API tests with an in-memory fake store.
 *
 * No Supabase (or network) required: the store module is replaced in the
 * require cache BEFORE the Express app is loaded, so the real controllers,
 * routes, middleware, validation and JWT/cookie logic all run against a
 * small in-memory store implementing the same contract as
 * BE/src/db/store.js (including FK-style cascades and unique violations).
 *
 * Run: npm test   (from BE/)
 */
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-that-is-long-enough';
// Mirrors the backend project's production config: the stable production
// frontend domain is allowlisted by exact CLIENT_URL match.
process.env.CLIENT_URL = process.env.CLIENT_URL || 'https://flow-board-sable.vercel.app';
process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

// ---------------------------------------------------------------------------
// In-memory fake store (same shapes/contract as BE/src/db/store.js)
// ---------------------------------------------------------------------------
const users = new Map();
const sessions = new Map();
const orgs = new Map();
const members = new Map();
const boards = new Map();
const cards = new Map();

const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const now = () => new Date().toISOString();
const dupError = () => { const e = new Error('duplicate key value violates unique constraint'); e.code = 11000; return e; };
const memberOf = (orgId, userId) => [...members.values()].find((m) => m.orgId === orgId && m.userId === userId) || null;

const fakeStore = {
  isUuid,

  // users
  async findUserById(id) {
    const u = users.get(id);
    return u ? { ...u } : null;
  },
  async findUserForLogin(identifier) {
    const byUsername = [...users.values()].find((u) => u.username === identifier);
    if (byUsername) return { ...byUsername };
    const byEmail = [...users.values()].find((u) => u.email === identifier.toLowerCase());
    return byEmail ? { ...byEmail } : null;
  },
  async findUserByUsernameOrEmail(username, email) {
    const found = [...users.values()].find((u) => u.username === username || u.email === email);
    return found ? { _id: found._id } : null;
  },
  async findUserByUsername(username) {
    const u = [...users.values()].find((x) => x.username === username);
    return u ? { ...u } : null;
  },
  async createUser({ username, email, password, role = 'user' }) {
    if ([...users.values()].some((u) => u.username === username || u.email === email)) throw dupError();
    const user = { _id: crypto.randomUUID(), id: undefined, username, email, password, role, createdAt: now(), updatedAt: now() };
    user.id = user._id;
    users.set(user._id, user);
    return { ...user };
  },

  // sessions
  async createSession({ userId, refreshTokenHash, ip, userAgent }) {
    const s = { _id: crypto.randomUUID(), user: userId, refreshTokenHash, ip: ip || 'unknown', userAgent: userAgent || 'unknown', revoked: false, createdAt: now(), updatedAt: now() };
    sessions.set(s._id, s);
    return { ...s };
  },
  async findActiveSessionsByUser(userId) {
    return [...sessions.values()].filter((s) => s.user === userId && !s.revoked).map((s) => ({ ...s }));
  },
  async getActiveSession(sessionId, userId) {
    const s = sessions.get(sessionId);
    return s && s.user === userId && !s.revoked ? { ...s } : null;
  },
  async revokeSession(sessionId) {
    const s = sessions.get(sessionId);
    if (s) { s.revoked = true; s.updatedAt = now(); }
  },
  async updateSessionRefreshHash(sessionId, refreshTokenHash) {
    const s = sessions.get(sessionId);
    if (s) { s.refreshTokenHash = refreshTokenHash; s.updatedAt = now(); }
  },

  // orgs
  async findOrgById(id) {
    const o = orgs.get(id);
    return o ? { ...o } : null;
  },
  async findOrgByNameAndCreator(orgName, createdBy) {
    const o = [...orgs.values()].find((x) => x.orgName === orgName && x.createdBy === createdBy);
    return o ? { ...o } : null;
  },
  async createOrg({ orgName, description, createdBy }) {
    if ([...orgs.values()].some((o) => o.orgName === orgName && o.createdBy === createdBy)) throw dupError();
    const org = { _id: crypto.randomUUID(), orgName, description, createdBy, createdAt: now(), updatedAt: now() };
    orgs.set(org._id, org);
    return { ...org };
  },
  async updateOrg(id, { orgName, description }) {
    const org = orgs.get(id);
    if (!org) return null;
    if ([...orgs.values()].some((o) => o._id !== id && o.orgName === orgName && o.createdBy === org.createdBy)) throw dupError();
    org.orgName = orgName; org.description = description; org.updatedAt = now();
    return { ...org };
  },
  async deleteOrg(id) {
    if (!orgs.has(id)) return false;
    // Mimic FK cascades: members, boards, and cards on those boards.
    const boardIds = new Set([...boards.values()].filter((b) => b.orgId === id).map((b) => b._id));
    for (const [cid, card] of cards) if (boardIds.has(card.boardId)) cards.delete(cid);
    for (const bid of boardIds) boards.delete(bid);
    for (const [mid, m] of members) if (m.orgId === id) members.delete(mid);
    orgs.delete(id);
    return true;
  },
  async listOwnedOrgIds(userId) {
    return [...orgs.values()].filter((o) => o.createdBy === userId).map((o) => o._id);
  },
  async listOrgsByIds(ids) {
    return ids.map((id) => orgs.get(id)).filter(Boolean).map((o) => ({ ...o }));
  },

  // members
  async findMembership(orgId, userId) {
    const m = isUuid(orgId) ? memberOf(orgId, userId) : null;
    return m ? { ...m } : null;
  },
  async isMember(orgId, userId) {
    return Boolean(memberOf(orgId, userId));
  },
  async isAdmin(orgId, userId) {
    const m = memberOf(orgId, userId);
    return Boolean(m && m.role === 'admin');
  },
  async createMember({ orgId, userId, username, role = 'user' }) {
    if (memberOf(orgId, userId)) throw dupError();
    const m = { _id: crypto.randomUUID(), orgId, userId, username, role, createdAt: now() };
    members.set(m._id, m);
    return { ...m };
  },
  async ensureAdminMember(orgId, userId) {
    if (!memberOf(orgId, userId)) {
      const m = { _id: crypto.randomUUID(), orgId, userId, username: undefined, role: 'admin', createdAt: now() };
      members.set(m._id, m);
    }
  },
  async listMembers(orgId) {
    return [...members.values()]
      .filter((m) => m.orgId === orgId)
      .map((m) => {
        const u = users.get(m.userId);
        return {
          ...m,
          userId: u ? { _id: u._id, username: u.username, email: u.email } : m.userId,
          username: m.username || (u && u.username),
        };
      });
  },
  async removeMember(orgId, userId) {
    const m = memberOf(orgId, userId);
    if (!m) return false;
    members.delete(m._id);
    return true;
  },
  async countAdmins(orgId) {
    return [...members.values()].filter((m) => m.orgId === orgId && m.role === 'admin').length;
  },
  async listMembershipOrgIds(userId) {
    return [...new Set([...members.values()].filter((m) => m.userId === userId).map((m) => m.orgId))];
  },
  async listMemberUserIds(orgIds) {
    return [...new Set([...members.values()].filter((m) => orgIds.includes(m.orgId)).map((m) => m.userId))];
  },

  // boards
  async createBoard({ name, description, orgId, createdBy }) {
    const b = { _id: crypto.randomUUID(), name, description, orgId, createdBy, createdAt: now(), updatedAt: now() };
    boards.set(b._id, b);
    return { ...b };
  },
  async listBoardsByOrg(orgId) {
    return [...boards.values()].filter((b) => b.orgId === orgId).map((b) => ({ ...b }));
  },
  async findBoardById(id) {
    const b = boards.get(id);
    return b ? { ...b } : null;
  },
  async deleteBoard(id) {
    if (!boards.has(id)) return false;
    for (const [cid, card] of cards) if (card.boardId === id) cards.delete(cid);
    boards.delete(id);
    return true;
  },
  async listBoardIdsByOrgs(orgIds) {
    return [...boards.values()].filter((b) => orgIds.includes(b.orgId)).map((b) => b._id);
  },

  // cards
  async createCard({ title, description, boardId, createdBy }) {
    const c = { _id: crypto.randomUUID(), title, description, status: 'up_next', boardId, createdBy, createdAt: now(), updatedAt: now() };
    cards.set(c._id, c);
    return { ...c };
  },
  async listCardsByBoard(boardId) {
    return [...cards.values()].filter((c) => c.boardId === boardId).map((c) => ({ ...c }));
  },
  async findCardById(id) {
    const c = cards.get(id);
    return c ? { ...c } : null;
  },
  async updateCardStatus(id, status) {
    const c = cards.get(id);
    if (!c) return null;
    c.status = status; c.updatedAt = now();
    return { ...c };
  },
  async deleteCard(id) {
    return cards.delete(id);
  },
  async cardStatusCounts(boardIds) {
    const counts = {};
    for (const c of cards.values()) {
      if (boardIds.includes(c.boardId)) counts[c.status] = (counts[c.status] || 0) + 1;
    }
    return counts;
  },
};

function injectStore() {
  const resolved = require.resolve(path.join(__dirname, '..', 'src', 'db', 'store.js'));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: fakeStore };
}
injectStore();

const app = require('../src/app');

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
let base;
async function req(method, urlPath, { token, cookie, body, origin } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie()[0] : res.headers.get('set-cookie');
  return { status: res.status, json, cookie: setCookie ? setCookie.split(';')[0] : undefined };
}

let passed = 0;
function check(name, condition, extra = '') {
  assert.ok(condition, `${name} ${extra}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
}

// ---------------------------------------------------------------------------
// Test flow
// ---------------------------------------------------------------------------
async function main() {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  try {
    console.log('Health');
    let r = await req('GET', '/api/health');
    check('GET /api/health → 200', r.status === 200 && r.json.message === 'Flow Board API is running', JSON.stringify(r));

    console.log('CORS origins');
    r = await req('GET', '/api/org', { origin: 'https://flow-board-sable.vercel.app' });
    check('frontend Vercel origin allowed (401 auth, not 403 CORS)', r.status === 401, JSON.stringify(r));

    r = await req('GET', '/api/org', { origin: base });
    check('same-origin request allowed (401 auth, not 403 CORS)', r.status === 401, JSON.stringify(r));

    r = await req('POST', '/api/auth/register', { origin: 'https://flow-board-sable.vercel.app', body: {} });
    check('register from frontend origin reaches validation (400, not 403)', r.status === 400, JSON.stringify(r));

    r = await req('GET', '/api/org', { origin: 'https://evil.example.com' });
    check('unknown cross-origin → 403 Origin is not allowed', r.status === 403 && r.json.message === 'Origin is not allowed', JSON.stringify(r));

    // Regression: login from a deployed Vercel preview URL returned
    // 403 "Origin is not allowed". Preview URLs are ephemeral
    // (flow-board-<deployment-hash>-<team>.vercel.app), so they are
    // allowed by shape over https — never by CLIENT_URL enumeration.
    r = await req('GET', '/api/org', { origin: 'https://flow-board-cperdq39e-omrajnexus31173.vercel.app' });
    check('deployed preview origin allowed (401 auth, not 403 CORS)', r.status === 401, JSON.stringify(r));

    r = await req('POST', '/api/auth/register', { origin: 'https://flow-board-cperdq39e-omrajnexus31173.vercel.app', body: {} });
    check('register from preview origin reaches validation (400, not 403)', r.status === 400, JSON.stringify(r));

    r = await req('GET', '/api/org', { origin: 'https://flow-board-git-main-omrajnexus31173.vercel.app' });
    check('branch preview origin allowed (401 auth, not 403 CORS)', r.status === 401, JSON.stringify(r));

    r = await req('GET', '/api/org', { origin: 'https://flow-board-evil.vercel.app' });
    check('bare flow-board-* project domain is not a preview shape → 403', r.status === 403 && r.json.message === 'Origin is not allowed', JSON.stringify(r));

    r = await req('GET', '/api/org', { origin: 'http://flow-board-cperdq39e-omrajnexus31173.vercel.app' });
    check('non-TLS preview origin → 403', r.status === 403 && r.json.message === 'Origin is not allowed', JSON.stringify(r));

    console.log('Auth');
    r = await req('POST', '/api/auth/register', { body: { username: 'ab', email: 'not-an-email', password: '123' } });
    check('register with invalid data → 400 validation', r.status === 400 && Array.isArray(r.json.errors), JSON.stringify(r));

    r = await req('POST', '/api/auth/register', { body: { username: 'alice', email: 'alice@example.com', password: 'secret123' } });
    check('register Alice → 201 + token + refresh cookie', r.status === 201 && !!r.json.accessToken && !!r.cookie, JSON.stringify(r));
    let aliceCookie = r.cookie;

    r = await req('POST', '/api/auth/register', { body: { username: 'alice2', email: 'alice@example.com', password: 'secret123' } });
    check('register duplicate email → 409', r.status === 409, JSON.stringify(r));

    r = await req('POST', '/api/auth/login', { body: { email: 'alice@example.com', password: 'wrong-password' } });
    check('login wrong password → 401', r.status === 401, JSON.stringify(r));

    r = await req('POST', '/api/auth/login', { body: { email: 'ghost@example.com', password: 'secret123' } });
    check('login unknown account → 401 (same message, no enumeration)', r.status === 401 && r.json.message === 'Invalid email, username, or password', JSON.stringify(r));

    r = await req('POST', '/api/auth/login', { body: { email: 'alice@example.com', password: 'secret123' } });
    check('login Alice → 200 + token + cookie', r.status === 200 && !!r.json.accessToken && !!r.cookie, JSON.stringify(r));
    const aliceLoginToken = r.json.accessToken;
    aliceCookie = r.cookie;

    r = await req('GET', '/api/org');
    check('GET /org without token → 401', r.status === 401, JSON.stringify(r));

    r = await req('GET', '/api/org', { token: aliceLoginToken });
    check('GET /org for new user → []', r.status === 200 && Array.isArray(r.json.orgs) && r.json.orgs.length === 0, JSON.stringify(r));

    console.log('Organizations');
    r = await req('POST', '/api/org/create', { token: aliceLoginToken, body: { orgName: 'Product Team', description: 'Shipping things' } });
    check('create org → 201', r.status === 201 && r.json.org && r.json.org.orgName === 'Product Team', JSON.stringify(r));
    const orgId = r.json.org._id;
    check('org id is a uuid', isUuid(orgId), orgId);

    r = await req('POST', '/api/org/create', { token: aliceLoginToken, body: { orgName: 'Product Team', description: 'dup' } });
    check('create same-name org → 200 existing restored', r.status === 200 && r.json.org._id === orgId, JSON.stringify(r));

    r = await req('GET', `/api/org/${orgId}`, { token: aliceLoginToken });
    check('get org → 200', r.status === 200 && r.json.org._id === orgId, JSON.stringify(r));

    r = await req('GET', '/api/org/not-an-id', { token: aliceLoginToken });
    check('get org with invalid id → 404', r.status === 404, JSON.stringify(r));

    console.log('Members & invites');
    r = await req('POST', '/api/auth/register', { body: { username: 'bob', email: 'bob@example.com', password: 'secret123' } });
    check('register Bob → 201', r.status === 201, JSON.stringify(r));
    const bobToken = r.json.accessToken;
    const bobCookie = r.cookie;

    r = await req('POST', `/api/org/${orgId}/invite`, { token: bobToken, body: { username: 'alice' } });
    check('non-admin invite → 403', r.status === 403, JSON.stringify(r));

    r = await req('POST', `/api/org/${orgId}/invite`, { token: aliceLoginToken, body: { username: 'bob' } });
    check('admin invites Bob → 201', r.status === 201, JSON.stringify(r));

    r = await req('POST', `/api/org/${orgId}/invite`, { token: aliceLoginToken, body: { username: 'bob' } });
    check('invite Bob twice → 400', r.status === 400, JSON.stringify(r));

    r = await req('POST', `/api/org/${orgId}/invite`, { token: aliceLoginToken, body: { username: 'ghost' } });
    check('invite unknown user → 404', r.status === 404, JSON.stringify(r));

    r = await req('GET', `/api/org/${orgId}/members`, { token: bobToken });
    check('members list populated with usernames', r.status === 200 && r.json.members.length === 2 && r.json.members.every((m) => m.userId && m.userId.username), JSON.stringify(r));

    console.log('Boards & cards');
    r = await req('POST', `/api/board/${orgId}`, { token: bobToken, body: { name: 'Launch', description: 'Q1' } });
    check('Bob (member) creates board → 201', r.status === 201 && r.json.board.name === 'Launch', JSON.stringify(r));
    const boardId = r.json.board._id;

    r = await req('POST', `/api/card/${boardId}`, { token: bobToken, body: { title: 'Task one', description: 'Do it' } });
    check('Bob creates card → 201 up_next', r.status === 201 && r.json.card.status === 'up_next', JSON.stringify(r));
    const cardId = r.json.card._id;

    r = await req('PATCH', `/api/card/${cardId}/status`, { token: bobToken, body: { status: 'bogus' } });
    check('invalid card status → 400', r.status === 400, JSON.stringify(r));

    r = await req('PATCH', `/api/card/${cardId}/status`, { token: bobToken, body: { status: 'in_progress' } });
    check('Bob moves card → 200 in_progress', r.status === 200 && r.json.card.status === 'in_progress', JSON.stringify(r));

    r = await req('GET', '/api/org/dashboard/summary', { token: aliceLoginToken });
    check('dashboard summary counts open card', r.status === 200 && r.json.summary.open === 1 && r.json.summary.done === 0 && r.json.summary.members === 2, JSON.stringify(r));

    r = await req('DELETE', `/api/card/${cardId}`, { token: bobToken });
    check('non-admin delete card → 403', r.status === 403, JSON.stringify(r));

    r = await req('PATCH', `/api/card/${cardId}/status`, { token: aliceLoginToken, body: { status: 'done' } });
    check('Alice moves card to done → 200', r.status === 200 && r.json.card.status === 'done', JSON.stringify(r));

    r = await req('GET', '/api/org/dashboard/summary', { token: aliceLoginToken });
    check('dashboard summary counts done card', r.status === 200 && r.json.summary.done === 1 && r.json.summary.open === 0, JSON.stringify(r));

    console.log('Admin-only actions');
    r = await req('PUT', `/api/org/${orgId}`, { token: bobToken, body: { orgName: 'Hijacked', description: '' } });
    check('non-admin update org → 403', r.status === 403, JSON.stringify(r));

    r = await req('DELETE', `/api/board/${boardId}`, { token: bobToken });
    check('non-admin delete board → 403', r.status === 403, JSON.stringify(r));

    console.log('Refresh-token rotation');
    const previousCookie = aliceCookie;
    r = await req('POST', '/api/auth/refresh-token', { cookie: previousCookie });
    check('refresh with cookie → 200 new access token', r.status === 200 && !!r.json.accessToken && !!r.cookie, JSON.stringify(r));

    r = await req('POST', '/api/auth/refresh-token', { cookie: previousCookie });
    check('reuse of rotated-out cookie → 403', r.status === 403, JSON.stringify(r));

    console.log('Card/board deletion');
    r = await req('DELETE', `/api/card/${cardId}`, { token: aliceLoginToken });
    check('admin deletes card → 200', r.status === 200, JSON.stringify(r));

    r = await req('POST', `/api/card/${boardId}`, { token: aliceLoginToken, body: { title: 'Orphan check' } });
    const orphanCardId = r.json.card._id;
    r = await req('DELETE', `/api/board/${boardId}`, { token: aliceLoginToken });
    check('admin deletes board → 200', r.status === 200, JSON.stringify(r));

    r = await req('GET', `/api/card/${boardId}/list`, { token: aliceLoginToken });
    check('cards of deleted board → 404 (no orphans)', r.status === 404, JSON.stringify(r));
    check('card documents were cascade-deleted', ![...cards.values()].some((c) => c._id === orphanCardId));

    console.log('Organization deletion (DB cascade)');
    r = await req('POST', '/api/org/create', { token: aliceLoginToken, body: { orgName: 'Temp Org', description: '' } });
    const tempOrgId = r.json.org._id;
    r = await req('POST', `/api/board/${tempOrgId}`, { token: aliceLoginToken, body: { name: 'Temp Board' } });
    const tempBoardId = r.json.board._id;
    await req('POST', `/api/card/${tempBoardId}`, { token: aliceLoginToken, body: { title: 'Temp card' } });

    r = await req('DELETE', `/api/org/${tempOrgId}`, { token: aliceLoginToken });
    check('admin deletes org → 200', r.status === 200, JSON.stringify(r));

    r = await req('GET', `/api/org/${tempOrgId}`, { token: aliceLoginToken });
    check('deleted org is gone → 403 for ex-member', r.status === 403, JSON.stringify(r));
    check('org boards/cards cascade-deleted', ![...boards.values()].some((b) => b._id === tempBoardId) && ![...cards.values()].some((c) => c.title === 'Temp card'));

    console.log('Member removal & logout');
    r = await req('GET', `/api/org/${orgId}/members`, { token: aliceLoginToken });
    const bobMember = r.json.members.find((m) => m.userId.username === 'bob');
    check('found Bob member record', !!bobMember, JSON.stringify(r));

    r = await req('DELETE', `/api/org/${orgId}/${bobMember.userId._id}`, { token: aliceLoginToken });
    check('admin removes Bob → 200', r.status === 200, JSON.stringify(r));

    r = await req('GET', `/api/org/${orgId}`, { token: bobToken });
    check('removed member loses access → 403', r.status === 403, JSON.stringify(r));

    r = await req('POST', '/api/auth/logout', { cookie: bobCookie });
    check('Bob logout → 200', r.status === 200, JSON.stringify(r));

    r = await req('POST', '/api/auth/refresh-token', { cookie: bobCookie });
    check('refresh after logout → 403 (session revoked)', r.status === 403, JSON.stringify(r));

    r = await req('GET', '/api/org/nope', { token: aliceLoginToken });
    check('unknown API route → 404 JSON', r.status === 404 && !!r.json.message, JSON.stringify(r));

    console.log(`\nAll ${passed} checks passed.`);
  } finally {
    server.close();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error('\nTEST FAILED:', error.message);
    process.exit(1);
  },
);
