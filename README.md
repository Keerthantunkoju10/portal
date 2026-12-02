# Multi-User DTR Task Assignment & QC Dashboard (Netlify Ready)

A secure, multi-user web application for assigning daily DTR tasks from **Team Leaders** to **QC Employees**, engineered for **Netlify** deployment with **zero leaked usernames or passwords** in source code or client assets.

## Security & Zero-Leak Design

1. **No Hardcoded Credentials**: No usernames, passwords, or demo login buttons exist in `public/index.html`, `public/js/app.js`, `database.js`, or git history.
2. **Server-Side Environment Secrets**: `JWT_SECRET`, `DATABASE_URL`, and optional bootstrap Team Leader credentials (`BOOTSTRAP_LEADER_USERNAME`, `BOOTSTRAP_LEADER_PASSWORD`) live exclusively in **Netlify Environment Variables** (never inside `public/`).
3. **HTTP-Only Signed Cookies**: Authentication uses `jsonwebtoken` stored in `httpOnly`, `secure`, `sameSite=lax` cookies so tokens cannot be read by client JavaScript.
4. **In-App Account Provisioning**: Once signed in, Team Leaders create and deactivate QC Employee accounts directly via **Manage Employees** (passwords hashed with `bcryptjs` and never returned by APIs).
5. **External PostgreSQL Persistence**: Uses `DATABASE_URL` (e.g., **Neon** or **Supabase** PostgreSQL) on Netlify so multi-user data persists reliably across serverless function invocations.

---

## Project Structure

- `netlify.toml` — Netlify publish (`public/`), serverless functions (`netlify/functions`), `/api/*` redirects, and security headers
- `netlify/functions/api.js` — Serverless entry point wrapping `app.js` with `serverless-http`
- `app.js` — Express application, JWT cookie auth, role-based access control, and REST APIs
- `server.js` — Local Node.js entry point (`npm start`)
- `database.js` — Dual PostgreSQL (`DATABASE_URL`) / local SQLite (`sql.js`) database adapter and env-based bootstrap
- `scripts/create-user.js` — CLI utility to create users locally or against `DATABASE_URL`
- `public/` — Static HTML, CSS, and JS frontend (the only folder served publicly by Netlify)

---

## Deploying to Netlify (Without Leaking Credentials)

### 1. Create a Free Hosted PostgreSQL Database
Create a PostgreSQL database on **Neon** (https://neon.tech) or **Supabase** (https://supabase.com) and copy the connection string (`DATABASE_URL`).

### 2. Push Code to GitHub
Ensure `.env` is NOT committed (`.gitignore` already excludes `.env`, `.env.*`, `.netlify/`, `data/`, and `node_modules/`).

```bash
git init
git add .
git commit -m "Deployable Netlify DTR QC Portal"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

### 3. Configure Netlify Site & Environment Variables
1. In **Netlify Dashboard**, click **Add new site -> Import an existing project** and select your GitHub repository.
2. Netlify automatically reads `netlify.toml` (`publish = "public"`, `functions = "netlify/functions"`).
3. Go to **Site configuration -> Environment variables** and add:
   - `NODE_ENV` = `production`
   - `JWT_SECRET` = `<generate a 64-char random hex string>`
   - `DATABASE_URL` = `<your Neon/Supabase PostgreSQL connection URL>`
   - `BOOTSTRAP_LEADER_USERNAME` = `<your chosen initial Team Leader username>`
   - `BOOTSTRAP_LEADER_NAME` = `<Team Leader full name>`
   - `BOOTSTRAP_LEADER_PASSWORD` = `<strong password (min 8 chars)>`
   - `BOOTSTRAP_LEADER_SECTION` = `North Feeder Zone`
4. Trigger a deploy (**Deploys -> Trigger deploy**).
5. Sign in to your live Netlify URL using your `BOOTSTRAP_LEADER_USERNAME` / `BOOTSTRAP_LEADER_PASSWORD`.
6. *(Recommended after first login)*: Remove `BOOTSTRAP_LEADER_PASSWORD` from Netlify Environment Variables and create all QC Employee accounts securely inside the portal via **Manage Employees**.

---

## Running Locally

1. Install **Node.js (v18+)**.
2. Copy `.env.example` to `.env` and install dependencies:
   ```bash
   npm install
   ```
3. Create your first local Team Leader via CLI (passwords are passed locally, never committed):
   ```bash
   node scripts/create-user.js EMP-101 leader1 "Team Leader" "YourStrongPass123" team_leader "North Feeder Zone"
   ```
4. Start the local server:
   ```bash
   npm start
   ```
5. Open `http://localhost:3000`.
