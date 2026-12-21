# Flow Board Frontend

The Flow Board frontend is a Vite-powered React SPA for organizations, boards, and cards. It includes a public product site, authentication screens, a workspace overview, organization management, and a working Kanban board backed by the Express API in `../BE/`.

## Local Development

```bash
npm install
npm run dev        # http://localhost:3000 — Vite proxies /api to http://localhost:5001
```

Start the backend separately (`cd ../BE && npm run dev`). No `FE/.env` is needed by default; see `FE/.env.example` if you deploy the API on a different origin.

## Production deployment

Deploy from the **repository root** as a single Vercel project (frontend + `/api` together). The root `vercel.json` builds this app into `FE/dist` and routes `/api/*` to the backend function. See the "Production builds" section of the root `README.md` for the exact Vercel settings and required environment variables (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`).

## Pages

- Landing page, About, Pricing, FAQ, Contact, Privacy
- Login and signup pages
- App workspace: organizations, members, boards, and cards

The authenticated workspace uses real API data. Sign up or log in, create an organization, add a board, and create or move cards through the three workflow columns.
