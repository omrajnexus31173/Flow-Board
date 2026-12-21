/**
 * End-to-end API tests with in-memory fake Mongoose models.
 *
 * No MongoDB (or network) required: the model modules are replaced in the
 * require cache BEFORE the Express app is loaded, so the real controllers,
 * routes, middleware, validation and JWT/cookie logic all run against a
 * small in-memory store that mimics the Mongoose query shapes they use.
 *
 * Run: npm test   (from BE/)
 */
process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/flow-board-test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-that-is-long-enough';
process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

// ---------------------------------------------------------------------------
// In-memory fake models
// ---------------------------------------------------------------------------
const newId = () => crypto.randomBytes(12).toString('hex');
const nowIso = () => new Date().toISOString();
const stores = {
  users: new Map(),
  sessions: new Map(),
  orgs: new Map(),
  orgMembers: new Map(),
  boards: new Map(),
  cards: new Map(),
};
const uniqueKeys = {
  users: [['username'], ['email']],
  orgs: [['orgName', 'createdBy']],
  orgMembers: [['orgId', 'userId']],
};

function matches(doc, query) {
  if (!query || !Object.keys(query).length) return true;
  return Object.entries(query).every(([key, value]) => {
    if (key === '$or') return value.some((sub) => matches(doc, sub));
    if (value && typeof value === 'object' && '$in' in value) {
      return value.$in.map(String).includes(String(doc[key]));
    }
    return String(doc[key]) === String(value);
  });
}

class Query {
  constructor(executor) { this._executor = executor; this._populateUserId = false; }
  select() { return this; }
  lean() { return this; }
  sort() { return this; }
  limit() { return this; }
  session() { return this; }
  populate() { this._populateUserId = true; return this; }
  then(onFulfilled, onRejected) {
    return Promise.resolve()
      .then(() => this._executor(this._populateUserId))
      .then(onFulfilled, onRejected);
  }
  catch(onRejected) { return this.then(undefined, onRejected); }
}

function makeDoc(store, fields, defaults = {}) {
  const doc = { _id: newId(), ...defaults, ...fields, createdAt: nowIso(), updatedAt: nowIso() };
  Object.defineProperty(doc, 'save', {
    enumerable: false,
    value: async function save() { this.updatedAt = nowIso(); store.set(this._id, this); return this; },
  });
  return doc;
}

function assertUnique(storeName, candidate, exceptId) {
  for (const keys of uniqueKeys[storeName] || []) {
    for (const existing of stores[storeName].values()) {
      if (exceptId && existing._id === exceptId) continue;
      if (keys.every((k) => String(existing[k]) === String(candidate[k]))) {
        const err = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      }
    }
  }
}

function populateMembers(docs) {
  return docs.map((doc) => {
    const user = stores.users.get(String(doc.userId));
    return {
      ...doc,
      userId: user ? { _id: user._id, username: user.username, email: user.email } : doc.userId,
    };
  });
}

function makeModel(storeName, defaults = {}) {
  const store = stores[storeName];
  const all = (query) => [...store.values()].filter((d) => matches(d, query));
  const findOneDoc = (query) => all(query)[0] || null;

  return {
    create: async (fields) => {
      assertUnique(storeName, fields);
      const doc = makeDoc(store, fields, defaults);
      store.set(doc._id, doc);
      return doc;
    },
    findOne: (query) => new Query(() => findOneDoc(query)),
    find: (query) => new Query((populate) => {
      const docs = all(query);
      return populate && storeName === 'orgMembers' ? populateMembers(docs) : docs;
    }),
    findById: (id) => new Query(() => store.get(String(id)) || null),
    findByIdAndUpdate: (id, update) => new Query(() => {
      const doc = store.get(String(id));
      if (!doc) return null;
      Object.assign(doc, (update && update.$set) || update || {});
      doc.updatedAt = nowIso();
      return doc;
    }),
    findByIdAndDelete: async (id) => {
      const doc = store.get(String(id)) || null;
      if (doc) store.delete(String(id));
      return doc;
    },
    findOneAndDelete: (query) => new Query(() => {
      const doc = findOneDoc(query);
      if (doc) store.delete(doc._id);
      return doc;
    }),
    updateOne: async (filter, update, options = {}) => {
      const doc = findOneDoc(filter);
      if (doc) {
        Object.assign(doc, (update && update.$set) || {});
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      }
      if (options.upsert) {
        const fields = { ...filter, ...((update && update.$setOnInsert) || {}) };
        assertUnique(storeName, fields);
        const created = makeDoc(store, fields, defaults);
        store.set(created._id, created);
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    },
    bulkWrite: async () => ({ ok: 1 }), // replaced below with a self-referencing version
    deleteOne: (query) => new Query(() => {
      const doc = findOneDoc(query);
      if (doc) store.delete(doc._id);
      return { deletedCount: doc ? 1 : 0 };
    }),
    deleteMany: async (query) => {
      const docs = all(query);
      docs.forEach((d) => store.delete(d._id));
      return { deletedCount: docs.length };
    },
    countDocuments: async (query) => all(query).length,
    distinct: async (field, query) => [...new Set(all(query).map((d) => String(d[field])))],
    exists: async (query) => findOneDoc(query),
    aggregate: async (pipeline) => {
      let docs = [...store.values()];
      for (const stage of pipeline) {
        if (stage.$match) docs = docs.filter((d) => matches(d, stage.$match));
        if (stage.$group) {
          const field = stage.$group._id.replace('$', '');
          const groups = new Map();
          for (const d of docs) groups.set(d[field], (groups.get(d[field]) || 0) + 1);
          return [...groups.entries()].map(([_id, count]) => ({ _id, count }));
        }
      }
      return docs;
    },
  };

}
// bulkWrite needs a self-reference; rebuild models with one.
const models = {};
for (const [name, model] of Object.entries({
  user: makeModel('users', { role: 'user' }),
  session: makeModel('sessions', { revoked: false }),
  org: makeModel('orgs', {}),
  orgMember: makeModel('orgMembers', { role: 'user' }),
  board: makeModel('boards', { description: '' }),
  card: makeModel('cards', { status: 'up_next', description: '' }),
})) {
  model.bulkWrite = async (ops) => {
    for (const op of ops) {
      if (op.updateOne) await model.updateOne(op.updateOne.filter, op.updateOne.update, op.updateOne);
    }
    return { ok: 1 };
  };
  models[name] = model;
}

function injectModel(relativePath, exportsValue) {
  const resolved = require.resolve(path.join(__dirname, '..', relativePath));
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports: exportsValue };
}
injectModel('src/models/user.model.js', models.user);
injectModel('src/models/session.model.js', models.session);
injectModel('src/models/org.model.js', models.org);
injectModel('src/models/orgMember.model.js', models.orgMember);
injectModel('src/models/board.model.js', models.board);
injectModel('src/models/card.model.js', models.card);

// Local MongoDB has no replica-set transactions; exercise the fallback path.
const mongoose = require('mongoose');
mongoose.startSession = async () => ({
  withTransaction: async () => { throw new Error('Transaction numbers are only allowed on a replica set'); },
  endSession: async () => {},
});

const app = require('../src/app');

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
let base;
async function req(method, urlPath, { token, cookie, body } = {}) {
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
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

    console.log('Auth');
    r = await req('POST', '/api/auth/register', { body: { username: 'ab', email: 'not-an-email', password: '123' } });
    check('register with invalid data → 400 validation', r.status === 400 && Array.isArray(r.json.errors), JSON.stringify(r));

    r = await req('POST', '/api/auth/register', { body: { username: 'alice', email: 'alice@example.com', password: 'secret123' } });
    check('register Alice → 201 + token + refresh cookie', r.status === 201 && !!r.json.accessToken && !!r.cookie, JSON.stringify(r));
    const aliceToken = r.json.accessToken;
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
    check('card documents were cascade-deleted', ![...stores.cards.values()].some((c) => c._id === orphanCardId));

    console.log('Organization deletion (transaction fallback)');
    r = await req('POST', '/api/org/create', { token: aliceLoginToken, body: { orgName: 'Temp Org', description: '' } });
    const tempOrgId = r.json.org._id;
    r = await req('POST', `/api/board/${tempOrgId}`, { token: aliceLoginToken, body: { name: 'Temp Board' } });
    const tempBoardId = r.json.board._id;
    await req('POST', `/api/card/${tempBoardId}`, { token: aliceLoginToken, body: { title: 'Temp card' } });

    r = await req('DELETE', `/api/org/${tempOrgId}`, { token: aliceLoginToken });
    check('admin deletes org → 200', r.status === 200, JSON.stringify(r));

    r = await req('GET', `/api/org/${tempOrgId}`, { token: aliceLoginToken });
    check('deleted org is gone → 403 for ex-member', r.status === 403, JSON.stringify(r));
    check('org boards/cards cascade-deleted', ![...stores.boards.values()].some((b) => b._id === tempBoardId) && ![...stores.cards.values()].some((c) => c.title === 'Temp card'));

    console.log('Member removal & logout');
    // resolve Bob's user id via members list (populated userId._id)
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
