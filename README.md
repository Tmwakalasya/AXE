# ECFL QC + Warranty App

New standalone project for the ECFL field operations MVP. The existing root Vite and Go projects remain untouched.

## Scripts

```bash
# frontend dev server
npm run dev

# backend API with disk persistence
npm run dev:server

# production build
npm run build

# serve the built frontend + API from one process
npm run server
```

This app intentionally reuses the workspace's already-installed React/Vite toolchain from the parent `node_modules` directory so it can run without changing the original projects.

## Local workflow

For day-to-day testing:

1. Run `npm run dev` for the frontend on `http://127.0.0.1:4173/`
2. Run `npm run dev:server` for the API on `http://127.0.0.1:4174/`

For a simple deployment-style check:

1. Run `npm run build`
2. Run `npm run server`
3. Open `http://127.0.0.1:4174/`

The backend persists QC issues, warranty issues, and notifications to `server/data/app-state.json`, which is treated as runtime data and ignored from git.

## Deploy tomorrow

Recommended platform: Render.

Why not Vercel for tomorrow:

- Vercel Functions currently run with a read-only filesystem and only writable `/tmp` scratch space.
- This app currently persists QC and warranty data to a local runtime file, so it needs either:
  - a long-running server with persistent disk, or
  - a refactor to external storage like Postgres, KV, or Blob.

Fastest deploy on Render:

1. Push this project to GitHub as its own repo.
2. In Render, either:
   - create a new `Web Service` manually, or
   - create a Blueprint using `ecfl-qc-warranty-app/render.yaml`
3. If creating it manually, use the repo root as the app root.
4. Use:
   - Build Command: `npm install && npm run build`
   - Start Command: `npm run server`
5. Add environment variable:
   - `DATA_DIR=/opt/render/project/src/storage`
6. Set the health check path to `/api/health`.
7. If you need data to survive restarts and deploys, attach a persistent disk mounted at `/opt/render/project/src/storage`.

Without a disk, the app still deploys, but saved issue data will reset on redeploy or restart.
