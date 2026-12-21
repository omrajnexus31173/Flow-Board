/**
 * Data-access layer over Supabase (Postgres).
 *
 * Controllers talk to this module (never to Supabase directly), and every
 * function returns plain objects shaped like the old Mongoose documents
 * (`_id`, `orgName`, `orgId`, `boardId`, `userId`, `createdAt`, …) so the
 * API responses the frontend expects are unchanged.
 *
 * The e2e tests stub this module with an in-memory implementation.
 */
const { getSupabase } = require('./supabase');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === 'string' && UUID_RE.test(value);

// Postgres unique-violation (23505) surfaces the same way the old Mongo
// duplicate-key error (11000) did, so controller checks keep working.
function throwIfError(error) {
  if (!error) return;
  const err = new Error(error.message || 'Database error');
  err.code = error.code === '23505' ? 11000 : error.code;
  throw err;
}

const mapUser = (row) => (row ? {
  _id: row.id, id: row.id, username: row.username, email: row.email,
  password: row.password, role: row.role,
  createdAt: row.created_at, updatedAt: row.updated_at,
} : null);

const mapSession = (row) => (row ? {
  _id: row.id, user: row.user_id, refreshTokenHash: row.refresh_token_hash,
  ip: row.ip, userAgent: row.user_agent, revoked: row.revoked,
  createdAt: row.created_at, updatedAt: row.updated_at,
} : null);

const mapOrg = (row) => (row ? {
  _id: row.id, orgName: row.org_name, description: row.description,
  createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
} : null);

const mapBoard = (row) => (row ? {
  _id: row.id, name: row.name, description: row.description, orgId: row.org_id,
  createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
} : null);

const mapCard = (row) => (row ? {
  _id: row.id, title: row.title, description: row.description, status: row.status,
  boardId: row.board_id, createdBy: row.created_by,
  createdAt: row.created_at, updatedAt: row.updated_at,
} : null);

function mapMember(row, userById = {}) {
  const user = row.user_id ? userById[String(row.user_id)] : null;
  return {
    _id: row.id,
    orgId: row.org_id,
    userId: user ? { _id: user.id, username: user.username, email: user.email } : row.user_id,
    username: row.username || (user && user.username) || undefined,
    role: row.role,
    createdAt: row.created_at,
  };
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
async function findUserById(id) {
  if (!isUuid(id)) return null;
  const { data, error } = await getSupabase()
    .from('users').select('id, username, email, role, created_at, updated_at')
    .eq('id', id).maybeSingle();
  throwIfError(error);
  return data ? { ...mapUser(data), password: undefined } : null;
}

async function findUserForLogin(identifier) {
  const supabase = getSupabase();
  let result = await supabase.from('users').select('*').eq('username', identifier).maybeSingle();
  throwIfError(result.error);
  if (!result.data) {
    result = await supabase.from('users').select('*').eq('email', identifier.toLowerCase()).maybeSingle();
    throwIfError(result.error);
  }
  return mapUser(result.data);
}

async function findUserByUsernameOrEmail(username, email) {
  const supabase = getSupabase();
  let result = await supabase.from('users').select('id').eq('username', username).maybeSingle();
  throwIfError(result.error);
  if (result.data) return { _id: result.data.id };
  result = await supabase.from('users').select('id').eq('email', email).maybeSingle();
  throwIfError(result.error);
  return result.data ? { _id: result.data.id } : null;
}

async function findUserByUsername(username) {
  const { data, error } = await getSupabase()
    .from('users').select('*').eq('username', username).maybeSingle();
  throwIfError(error);
  return mapUser(data);
}

async function createUser({ username, email, password, role = 'user' }) {
  const { data, error } = await getSupabase()
    .from('users').insert({ username, email, password, role }).select('*').single();
  throwIfError(error);
  return mapUser(data);
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------
async function createSession({ userId, refreshTokenHash, ip, userAgent }) {
  const { data, error } = await getSupabase()
    .from('sessions')
    .insert({ user_id: userId, refresh_token_hash: refreshTokenHash, ip: ip || 'unknown', user_agent: userAgent || 'unknown' })
    .select('*').single();
  throwIfError(error);
  return mapSession(data);
}

async function findActiveSessionsByUser(userId) {
  const { data, error } = await getSupabase()
    .from('sessions').select('*').eq('user_id', userId).eq('revoked', false);
  throwIfError(error);
  return (data || []).map(mapSession);
}

async function getActiveSession(sessionId, userId) {
  if (!isUuid(sessionId)) return null;
  const { data, error } = await getSupabase()
    .from('sessions').select('*')
    .eq('id', sessionId).eq('user_id', userId).eq('revoked', false).maybeSingle();
  throwIfError(error);
  return mapSession(data);
}

async function revokeSession(sessionId) {
  const { error } = await getSupabase()
    .from('sessions').update({ revoked: true }).eq('id', sessionId);
  throwIfError(error);
}

async function updateSessionRefreshHash(sessionId, refreshTokenHash) {
  const { error } = await getSupabase()
    .from('sessions').update({ refresh_token_hash: refreshTokenHash }).eq('id', sessionId);
  throwIfError(error);
}

// ---------------------------------------------------------------------------
// Organizations
// ---------------------------------------------------------------------------
async function findOrgById(id) {
  if (!isUuid(id)) return null;
  const { data, error } = await getSupabase()
    .from('orgs').select('*').eq('id', id).maybeSingle();
  throwIfError(error);
  return mapOrg(data);
}

async function findOrgByNameAndCreator(orgName, createdBy) {
  const { data, error } = await getSupabase()
    .from('orgs').select('*').eq('org_name', orgName).eq('created_by', createdBy).maybeSingle();
  throwIfError(error);
  return mapOrg(data);
}

async function createOrg({ orgName, description, createdBy }) {
  const { data, error } = await getSupabase()
    .from('orgs').insert({ org_name: orgName, description, created_by: createdBy }).select('*').single();
  throwIfError(error);
  return mapOrg(data);
}

async function updateOrg(id, { orgName, description }) {
  const { data, error } = await getSupabase()
    .from('orgs').update({ org_name: orgName, description }).eq('id', id).select('*').maybeSingle();
  throwIfError(error);
  return mapOrg(data);
}

// FK cascades remove the org's members, boards and (via boards) cards in the
// same atomic statement.
async function deleteOrg(id) {
  const { data, error } = await getSupabase()
    .from('orgs').delete().eq('id', id).select('id');
  throwIfError(error);
  return Boolean(data && data.length);
}

async function listOwnedOrgIds(userId) {
  const { data, error } = await getSupabase()
    .from('orgs').select('id').eq('created_by', userId);
  throwIfError(error);
  return (data || []).map((row) => row.id);
}

async function listOrgsByIds(ids) {
  if (!ids.length) return [];
  const { data, error } = await getSupabase()
    .from('orgs').select('*').in('id', ids);
  throwIfError(error);
  return (data || []).map(mapOrg);
}

// ---------------------------------------------------------------------------
// Org members
// ---------------------------------------------------------------------------
async function findMembership(orgId, userId) {
  if (!isUuid(orgId)) return null;
  const { data, error } = await getSupabase()
    .from('org_members').select('*').eq('org_id', orgId).eq('user_id', userId).maybeSingle();
  throwIfError(error);
  return data ? mapMember(data) : null;
}

async function isMember(orgId, userId) {
  return Boolean(await findMembership(orgId, userId));
}

async function isAdmin(orgId, userId) {
  if (!isUuid(orgId)) return false;
  const { data, error } = await getSupabase()
    .from('org_members').select('id')
    .eq('org_id', orgId).eq('user_id', userId).eq('role', 'admin').maybeSingle();
  throwIfError(error);
  return Boolean(data);
}

async function createMember({ orgId, userId, username, role = 'user' }) {
  const { data, error } = await getSupabase()
    .from('org_members')
    .insert({ org_id: orgId, user_id: userId, username: username || null, role })
    .select('*').single();
  throwIfError(error);
  return mapMember(data);
}

// Repair path: guarantee the org creator holds an admin membership.
async function ensureAdminMember(orgId, userId) {
  const { error } = await getSupabase()
    .from('org_members')
    .upsert({ org_id: orgId, user_id: userId, role: 'admin' }, { onConflict: 'org_id,user_id', ignoreDuplicates: true });
  throwIfError(error);
}

async function listMembers(orgId) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('org_members').select('*').eq('org_id', orgId);
  throwIfError(error);
  const rows = data || [];
  if (!rows.length) return [];
  const userIds = [...new Set(rows.map((row) => row.user_id))];
  const { data: users, error: usersError } = await supabase
    .from('users').select('id, username, email').in('id', userIds);
  throwIfError(usersError);
  const userById = Object.fromEntries((users || []).map((u) => [u.id, u]));
  return rows.map((row) => mapMember(row, userById));
}

async function removeMember(orgId, userId) {
  const { data, error } = await getSupabase()
    .from('org_members').delete().eq('org_id', orgId).eq('user_id', userId).select('id');
  throwIfError(error);
  return Boolean(data && data.length);
}

async function countAdmins(orgId) {
  const { count, error } = await getSupabase()
    .from('org_members').select('id', { count: 'exact', head: true })
    .eq('org_id', orgId).eq('role', 'admin');
  throwIfError(error);
  return count || 0;
}

async function listMembershipOrgIds(userId) {
  const { data, error } = await getSupabase()
    .from('org_members').select('org_id').eq('user_id', userId);
  throwIfError(error);
  return [...new Set((data || []).map((row) => row.org_id))];
}

async function listMemberUserIds(orgIds) {
  if (!orgIds.length) return [];
  const { data, error } = await getSupabase()
    .from('org_members').select('user_id').in('org_id', orgIds);
  throwIfError(error);
  return [...new Set((data || []).map((row) => row.user_id))];
}

// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------
async function createBoard({ name, description, orgId, createdBy }) {
  const { data, error } = await getSupabase()
    .from('boards').insert({ name, description, org_id: orgId, created_by: createdBy }).select('*').single();
  throwIfError(error);
  return mapBoard(data);
}

async function listBoardsByOrg(orgId) {
  const { data, error } = await getSupabase()
    .from('boards').select('*').eq('org_id', orgId).order('created_at', { ascending: true });
  throwIfError(error);
  return (data || []).map(mapBoard);
}

async function findBoardById(id) {
  if (!isUuid(id)) return null;
  const { data, error } = await getSupabase()
    .from('boards').select('*').eq('id', id).maybeSingle();
  throwIfError(error);
  return mapBoard(data);
}

// Cards are removed by the FK cascade from boards.
async function deleteBoard(id) {
  const { data, error } = await getSupabase()
    .from('boards').delete().eq('id', id).select('id');
  throwIfError(error);
  return Boolean(data && data.length);
}

async function listBoardIdsByOrgs(orgIds) {
  if (!orgIds.length) return [];
  const { data, error } = await getSupabase()
    .from('boards').select('id').in('org_id', orgIds);
  throwIfError(error);
  return (data || []).map((row) => row.id);
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------
async function createCard({ title, description, boardId, createdBy }) {
  const { data, error } = await getSupabase()
    .from('cards').insert({ title, description, board_id: boardId, created_by: createdBy }).select('*').single();
  throwIfError(error);
  return mapCard(data);
}

async function listCardsByBoard(boardId) {
  const { data, error } = await getSupabase()
    .from('cards').select('*').eq('board_id', boardId).order('created_at', { ascending: true });
  throwIfError(error);
  return (data || []).map(mapCard);
}

async function findCardById(id) {
  if (!isUuid(id)) return null;
  const { data, error } = await getSupabase()
    .from('cards').select('*').eq('id', id).maybeSingle();
  throwIfError(error);
  return mapCard(data);
}

async function updateCardStatus(id, status) {
  const { data, error } = await getSupabase()
    .from('cards').update({ status }).eq('id', id).select('*').maybeSingle();
  throwIfError(error);
  return mapCard(data);
}

async function deleteCard(id) {
  const { data, error } = await getSupabase()
    .from('cards').delete().eq('id', id).select('id');
  throwIfError(error);
  return Boolean(data && data.length);
}

async function cardStatusCounts(boardIds) {
  const counts = {};
  if (!boardIds.length) return counts;
  const { data, error } = await getSupabase()
    .from('cards').select('status').in('board_id', boardIds);
  throwIfError(error);
  for (const row of data || []) counts[row.status] = (counts[row.status] || 0) + 1;
  return counts;
}

module.exports = {
  isUuid,
  // users
  findUserById, findUserForLogin, findUserByUsernameOrEmail, findUserByUsername, createUser,
  // sessions
  createSession, findActiveSessionsByUser, getActiveSession, revokeSession, updateSessionRefreshHash,
  // orgs
  findOrgById, findOrgByNameAndCreator, createOrg, updateOrg, deleteOrg, listOwnedOrgIds, listOrgsByIds,
  // members
  findMembership, isMember, isAdmin, createMember, ensureAdminMember, listMembers,
  removeMember, countAdmins, listMembershipOrgIds, listMemberUserIds,
  // boards
  createBoard, listBoardsByOrg, findBoardById, deleteBoard, listBoardIdsByOrgs,
  // cards
  createCard, listCardsByBoard, findCardById, updateCardStatus, deleteCard, cardStatusCounts,
};
