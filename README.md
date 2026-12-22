# Flow Board

Flow Board is a collaborative project-management application built around organizations, Kanban boards, and cards. Teams can create organizations, invite members, create boards, and move cards through three workflow stages: **Up next**, **In progress**, and **Done**.

The repository is a small monorepo with independent frontend and backend applications:

```text
flow-board/
├── FE/                 # Vite + React frontend
│   ├── src/            # Public pages, auth screens, workspace UI (App.jsx, AppPrivate.jsx, PublicPages.jsx)
│   └── src/lib/api.js  # Browser API client and auth-token handling
├── api/                # Vercel function entry (delegates to BE/)
└── BE/                 # Express API
    ├── src/routes/     # Auth, organization, board, and card routes
    ├── src/controllers/
    ├── src/db/         # Supabase client + data-access store
    └── server.js       # API entry point
```

## Features

- User registration and login with JWT access tokens.
- HTTP-only refresh-token cookies and access-token refresh.
- Organization creation and organization switching.
- Organization member invitations by username.
- Board creation, listing, and deletion.
- Card creation, listing, status updates, and deletion.
- Role-aware administrative actions for deleting boards and cards.
- Responsive marketing pages and authenticated workspace UI.
- Light/dark theme support.
- Supabase (Postgres) persistence; IDs are UUIDs, deletes cascade via foreign keys.

## Technology stack

### Frontend

- Vite 7 and React 19
- React Router for public, auth, and workspace routes
- Custom responsive CSS design system
- Lucide React icons

### Backend

- Node.js and Express
- Supabase Postgres via `@supabase/supabase-js` (service-role key, server-side only; Row Level Security enabled with no anon access)
- JWT access and refresh tokens
- `bcryptjs` (pure JavaScript, no native build) for password and refresh-token hashing
- CORS, cookie parsing, Morgan, and security middleware dependencies
- Vercel-compatible server entry point

## Prerequisites

- Node.js 18 or newer.
- npm 6 or newer.
- A Supabase project (free tier works). Create it at supabase.com, then run `supabase/schema.sql` in its SQL Editor to create the tables.

## Installation

Clone the repository and install dependencies for both applications:

```bash
git clone <repository-url>
cd flow-board

cd BE
npm install

cd ../FE
npm install
```

## Environment configuration

### Backend

Create `BE/.env`:

```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=replace-with-your-service-role-key
JWT_SECRET=replace-with-a-long-random-secret
CLIENT_URL=http://localhost:3000
PORT=5001
NODE_ENV=development
```

Required variables:

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL (Dashboard → Project Settings → API). |
| `SUPABASE_SERVICE_ROLE_KEY` | Service-role key (server-side only — bypasses RLS; never expose in the frontend). |
| `JWT_SECRET` | Secret used to sign and verify access and refresh tokens. |

Optional or environment-specific variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `CLIENT_URL` | localhost origins on ports 3000/3001/4173 | Comma-separated extra frontend origins accepted by CORS. Not needed for the single-project Vercel deployment (same-origin `/api`). |
| `PORT` | `5001` | Port used by the Express server. |
| `NODE_ENV` | unset | Enables production cookie behavior when set to `production`. |
| `COOKIE_SAMESITE` | `lax` | Refresh-cookie SameSite value. Only set to `none` for a split frontend/API deployment over HTTPS. |

Keep `.env` files out of source control. `BE/.gitignore` already ignores the backend environment file, and the frontend ignores `.env*` files.

### Frontend

The frontend calls the same-origin `/api` path by default — in production the single Vercel project serves the frontend and API together, and in development Vite proxies `/api` to `http://localhost:5001` (see `FE/vite.config.js`). Set `VITE_API_URL` only for a split deployment where the API lives on another origin; it must include the `/api` path because the frontend appends route paths such as `/auth/login` and `/org/` to it.

## Running locally

Start the backend in one terminal:

```bash
cd BE
npm run dev
```

The API is available at `http://localhost:5001`.

Start the frontend in a second terminal:

```bash
cd FE
npm run dev
```

The Vite development server is available at `http://localhost:3000`.

Verify that the API is running:

```bash
curl http://localhost:5001/api/health
```

Expected response:

```json
{"message":"Flow Board API is running"}
```

No CORS setup is needed locally: the browser only talks to the Vite origin (`http://localhost:3000`), which proxies `/api` to the backend. If you bypass the proxy by setting `VITE_API_URL` to point at the backend directly, set the backend `CLIENT_URL` to the exact frontend origin instead.

## End-to-end user flow

1. Open the frontend and create an account at `/signup`.
2. The backend creates the user, hashes the password, returns an access token, and sets an HTTP-only refresh-token cookie.
3. The frontend stores the access token in browser `localStorage` under `flowboard_access_token` and sends it as a Bearer token on protected API requests.
4. Open `/app/organizations` and create an organization. The creator is added as an organization administrator.
5. Invite another registered user by username.
6. Create a board inside the selected organization.
7. Open the board and create cards. New cards begin in `up_next`.
8. Move cards between `up_next`, `in_progress`, and `done`.
9. Organization administrators can remove members and delete boards or cards where supported by the workspace UI and API.
10. Logout attempts to revoke the refresh session and clears the frontend's locally stored access token.

## Application routes

### Public frontend routes

| Route | Description |
| --- | --- |
| `/` | Landing page |
| `/about` | About page |
| `/pricing` | Pricing page |
| `/faq` | Frequently asked questions |
| `/contact` | Contact page |
| `/login` | Login form |
| `/signup` | Registration form |
| `/privacy` | Privacy page |

### Authenticated frontend routes

| Route | Description |
| --- | --- |
| `/app` | Workspace overview |
| `/app/organizations` | Organizations, members, and boards |
| `/app/organizations/:orgId/boards/:boardId` | Board and card workspace |

## Backend API

The API base path is `/api`. Protected endpoints use:

```http
Authorization: Bearer <access-token>
```

Browser requests also include credentials so the refresh-token cookie can be sent to the authentication endpoints.

### Health

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | No | API health check |

### Authentication

| Method | Endpoint | Auth | Body |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | No | `{ "username": "ada", "email": "ada@example.com", "password": "secret123" }` |
| `POST` | `/api/auth/login` | No | `{ "email": "ada@example.com", "password": "secret123" }` or use `username` |
| `POST` | `/api/auth/refresh-token` | Refresh cookie | No body |
| `POST` | `/api/auth/logout` | Refresh cookie | No body |

Registration and login return an access token. The refresh token is set as an HTTP-only cookie and is not exposed to browser JavaScript.

### Organizations and members

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/org/` | Yes | List organizations |
| `POST` | `/api/org/create` | Yes | Create an organization; creator becomes an admin |
| `GET` | `/api/org/:id` | Yes | Get one organization |
| `GET` | `/api/org/:id/members` | Yes | List organization members |
| `POST` | `/api/org/:orgId/invite` | Yes | Add a registered user by username |
| `DELETE` | `/api/org/:id/:userId` | Yes | Remove a member |

Create-organization body:

```json
{
  "orgName": "Product Team",
  "description": "Product planning and delivery"
}
```

Invite body:

```json
{
  "username": "teammate"
}
```

### Boards

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/board/:orgId` | Yes | Create a board in an organization |
| `GET` | `/api/board/:orgId/list` | Yes | List boards in an organization |
| `DELETE` | `/api/board/:boardId` | Yes | Delete a board; organization admin required |

Create-board body:

```json
{
  "name": "Q1 Launch",
  "description": "Tasks for the Q1 launch"
}
```

### Cards

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/card/:boardId` | Yes | Create a card |
| `GET` | `/api/card/:boardId/list` | Yes | List cards in a board |
| `PATCH` | `/api/card/:cardId/status` | Yes | Update a card status |
| `DELETE` | `/api/card/:cardId` | Yes | Delete a card; organization admin required |

Create-card body:

```json
{
  "title": "Prepare launch checklist",
  "description": "Confirm owners and due dates"
}
```

Status-update body:

```json
{
  "status": "in_progress"
}
```

Valid statuses are `up_next`, `in_progress`, and `done`.

## Data model

Supabase Postgres stores the application in these tables (see `supabase/schema.sql`):

- `users`: username, email, password hash, and role (`user` or `admin`).
- `sessions`: hashed refresh token, user, request metadata, revocation state, and timestamps.
- `orgs`: organization name, description, and creator.
- `org_members`: organization-user membership and membership role.
- `boards`: board name, description, organization, and creator.
- `cards`: title, description, status, board, and creator.

Foreign keys cascade on delete, so deleting a board removes its cards and deleting an organization removes its members, boards, and cards atomically. Row Level Security is enabled with no policies — only the backend's service-role key can access the data.

The relationship is:

```text
User ──< OrgMember >── Organization ──< Board ──< Card
```

## Authentication details

- Passwords are hashed with `bcryptjs` before storage.
- Access tokens expire after 15 minutes.
- Refresh tokens expire after 7 days and are stored in an HTTP-only cookie.
- The frontend adds the access token to protected requests as `Authorization: Bearer ...`.
- The frontend persists the access token in `localStorage`; use HTTPS and review this choice before production use.
- Production refresh cookies use `secure` and `sameSite: lax` because the frontend and API are same-origin in the recommended deployment. (Split-domain deployments can set `COOKIE_SAMESITE=none`; that requires HTTPS.)

## Production builds

Build and run the frontend:

```bash
cd FE
npm run build
npm start
```

Run the backend in production mode:

```bash
cd BE
NODE_ENV=production npm start
```

Deploy as **one Vercel project from the repository root** (`omrajnexus31173/Flow-Board` @ `main`, Root Directory `./`). The root `vercel.json` builds the Vite app into `FE/dist` and routes `/api/*` to this repo's own serverless function (`api/index.js` → `BE/`, Supabase-backed), falling back to the SPA entry point for deep links such as `/app/organizations`. Frontend and API are same-origin, so the HTTP-only refresh cookie stays first-party and every deployment domain (production, preview, custom) is allowed by the backend's same-origin CORS rule — no `CLIENT_URL` configuration needed. The former standalone backend deployment (`flow-board-server-main-01.vercel.app`) is no longer used and can be paused or deleted. (`FE/vercel.json` remains only as a fallback for projects whose Root Directory is `FE/`; it proxies `/api` to the production deployment above.)

**Backend CORS:** the backend must allow the frontend's origin, or browsers get `403 Origin is not allowed` on auth calls. In this single-project deployment requests are same-origin, which the backend always allows. As defense-in-depth for split deployments it also allows exact `CLIENT_URL` entries and this project's https Vercel preview URL shapes (`flow-board-<deployment-hash>-<team>.vercel.app`, `flow-board-git-<branch>-<team>.vercel.app`); bare `flow-board-<name>.vercel.app` domains are not allowed by pattern, and unknown cross-site origins still get 403.

| Setting | Value |
| --- | --- |
| Root Directory | `./` (repository root) |
| Framework Preset | Vite |
| Install Command | `npm install` |
| Build Command | `npm --prefix FE install && npm --prefix FE run build` |
| Output Directory | `FE/dist` |

These settings are already committed in the root `vercel.json`, so importing the repo into Vercel is enough. Set these two secrets on the project (Settings → Environment Variables → Production, then redeploy):

- `SUPABASE_SERVICE_ROLE_KEY`: from the Supabase `flow-board` project (Dashboard → Project Settings → API → `service_role` secret). Server-only — never commit it to git and never use a `VITE_` prefix. The schema (`supabase/schema.sql`) is already applied to that project.
- `JWT_SECRET`: a long, random signing secret (`openssl rand -hex 32`).

`SUPABASE_URL` is already committed in the root `vercel.json` `env` block (public value `https://qicxdbsbmitsdflerfev.supabase.co`). If `/api/health` ever returns the 503 "Server is not configured" response, also add `SUPABASE_URL` in the dashboard with that value and redeploy.

`NODE_ENV=production` is set by Vercel automatically. Never put backend secrets in frontend (`VITE_`-prefixed) environment variables.

The backend can also be deployed as its own Vercel project (Root Directory `BE`, see `BE/vercel.json` → `BE/api/index.js`) for a split deployment, but the live site uses the single-project setup above.

#### Redeploying the live site (one project)

1. Connect the Vercel project to `omrajnexus31173/Flow-Board` @ `main`, Root Directory `./`.
2. Set `SUPABASE_SERVICE_ROLE_KEY` and `JWT_SECRET` (Production) as above.
3. Redeploy, then check `https://<deployment-domain>/api/health` returns `{"message":"Flow Board API is running"}`.
4. Hard-refresh (Ctrl+Shift+R), test signup/login, create an organization.

Note: accounts/data from the former MongoDB backend are not carried over — users register fresh on the Supabase database.

## Available scripts

### Frontend (`FE/`)

```bash
npm run dev      # Start Vite development server
npm run build    # Create a production build
npm start        # Serve the production build
npm run lint     # Run the configured lint command
npm run format   # Format the frontend source tree with Prettier
```

### Backend (`BE/`)

```bash
npm run dev      # Start the API with nodemon
npm start        # Start the API with Node.js
npm test         # End-to-end API tests (in-memory fake store, no Supabase needed)
```

## Troubleshooting

### The browser reports a CORS error

In the single-project Vercel deployment the frontend and API are same-origin, so no CORS setup is needed. For local split setups (direct `VITE_API_URL` calls), make sure `BE/.env` contains the exact frontend origin, including scheme and port:

```env
CLIENT_URL=http://localhost:3000
```

Restart the backend after changing environment variables.

### The frontend cannot reach the API

Check that the backend is running on port `5001`. By default the frontend uses the same-origin `/api` path and Vite proxies it to `http://localhost:5001`, so no `FE/.env` is required. In production, confirm `/api/health` answers (it proxies to the existing backend deployment) and that the rewrite destination in `vercel.json` points at a healthy backend. If you switched the rewrite to this project's own function, confirm `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`/`JWT_SECRET` are set (a missing variable returns a clear `503 Server is not configured`).

### Protected requests return 401 or 403

Register or log in again and confirm that the access token exists in browser storage. Expired access tokens are refreshed automatically; if the refresh cookie has also expired, the app clears the stale token and returns you to `/login`.

### Organization or board data is empty

Confirm that `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` point at the project where `supabase/schema.sql` was run. Also confirm that the logged-in user is a member of the organization; board and card access is membership-based.

## Project status and considerations

This project is an actively evolving application. The backend ships with end-to-end API tests (`cd BE && npm test`). Before a wider production launch, review authorization coverage for every organization-management endpoint, add UI tests, add request validation to all resources, and decide whether browser `localStorage` is the appropriate access-token storage strategy for the threat model.

## License

The frontend includes an ISC license file in `FE/LICENSE`. Check the repository's licensing requirements before redistributing the complete monorepo.
