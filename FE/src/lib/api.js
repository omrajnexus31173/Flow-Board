// Same-origin by default: production serves /api from the same Vercel
// project, and in development Vite proxies /api to the local backend
// (see vite.config.js). Set VITE_API_URL only for a split deployment where
// the API really lives on another origin (it must include the /api path).
const API_URL = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

export const tokenStore = {
  get: () => localStorage.getItem("flowboard_access_token"),
  set: (token) => localStorage.setItem("flowboard_access_token", token),
  clear: () => {
    localStorage.removeItem("flowboard_access_token");
    localStorage.removeItem("flowboard_user");
  },
};

async function readData(res) {
  const raw = await res.text();
  if (!raw) return {};
  try { return JSON.parse(raw); }
  catch {
    const isHtml = /text\/html/i.test(res.headers.get("content-type") || "") || /^\s*<!doctype html/i.test(raw);
    return {
      invalidResponse: true,
      message: isHtml
        ? "The API returned the website page instead of data. Check the production API rewrite."
        : raw,
    };
  }
}

// Refresh tokens rotate on every use, so parallel 401 responses must share
// ONE refresh request — racing refreshes invalidate each other's cookies.
let refreshPromise = null;
function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const refresh = await fetch(`${API_URL}/auth/refresh-token`, { method: "POST", credentials: "include" });
        const data = await readData(refresh);
        if (refresh.ok && data.accessToken) {
          tokenStore.set(data.accessToken);
          return data.accessToken;
        }
      } catch { /* fall through: treated as an expired session below */ }
      return null;
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && options.body) headers.set("Content-Type", "application/json");
  const token = tokenStore.get();
  if (token && options.auth !== false) headers.set("Authorization", `Bearer ${token}`);

  let response = await fetch(`${API_URL}${path}`, { ...options, headers, credentials: "include" });
  let data = await readData(response);
  if (response.status === 401 && token && options.auth !== false && path !== "/auth/refresh-token") {
    const newToken = await refreshAccessToken();
    if (newToken) {
      headers.set("Authorization", `Bearer ${newToken}`);
      response = await fetch(`${API_URL}${path}`, { ...options, headers, credentials: "include" });
      data = await readData(response);
    } else {
      // Session is really gone: clear the stale token and send the user to
      // sign in instead of leaving them on a broken workspace page.
      tokenStore.clear();
      if (window.location.pathname.startsWith("/app")) {
        window.location.assign("/login");
      }
    }
  }
  if (!response.ok || data?.invalidResponse) throw new Error(data?.message || data?.errors?.[0]?.msg || "Something went wrong");
  if (data.accessToken) tokenStore.set(data.accessToken);
  return data;
}

export const api = {
  health: () => request("/health", { auth: false }),
  register: (payload) => request("/auth/register", { method: "POST", auth: false, body: JSON.stringify(payload) }),
  login: (payload) => request("/auth/login", { method: "POST", auth: false, body: JSON.stringify(payload) }),
  currentUser: () => request("/auth/me"),
  logout: () => request("/auth/logout", { method: "POST" }).finally(tokenStore.clear),
  organizations: () => request("/org"),
  dashboardSummary: () => request("/org/dashboard/summary"),
  organization: (id) => request(`/org/${id}`),
  createOrganization: (payload) => request("/org/create", { method: "POST", body: JSON.stringify(payload) }),
  updateOrganization: (id, payload) => request(`/org/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteOrganization: (id) => request(`/org/${id}`, { method: "DELETE" }),
  members: (id) => request(`/org/${id}/members`),
  invite: (id, username) => request(`/org/${id}/invite`, { method: "POST", body: JSON.stringify({ username }) }),
  removeMember: (orgId, userId) => request(`/org/${orgId}/${userId}`, { method: "DELETE" }),
  boards: (orgId) => request(`/board/${orgId}/list`),
  createBoard: (orgId, payload) => request(`/board/${orgId}`, { method: "POST", body: JSON.stringify(payload) }),
  deleteBoard: (id) => request(`/board/${id}`, { method: "DELETE" }),
  cards: (boardId) => request(`/card/${boardId}/list`),
  createCard: (boardId, payload) => request(`/card/${boardId}`, { method: "POST", body: JSON.stringify(payload) }),
  updateCard: (id, status) => request(`/card/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) }),
  deleteCard: (id) => request(`/card/${id}`, { method: "DELETE" }),
};

export function userFromStorage() {
  try { return JSON.parse(localStorage.getItem("flowboard_user") || "null"); } catch { return null; }
}

export function orgId(org) { return org?._id || org?.id || ""; }
