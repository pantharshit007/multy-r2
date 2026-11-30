# AGENTS.md

## Project

Multy R2 is a React UI for managing multiple Worker endpoints.
The client (Pages) and server (Worker) are independent deploys.

## Current Model

- Endpoint records live in browser localStorage.
- Each record has `endPoint`, `apiKey`, and optional `customDomain`.
- The UI sends `apiKey` as `x-api-key` to the selected endpoint.
- Multiple Worker endpoints are supported.
- Do not require Worker bindings in the UI endpoint form.
- The client never assumes it is same-origin with a Worker; every API base is explicit.

## Deploy split

- **Client**: Vite SPA, hosted on Cloudflare Pages (`pnpm deploy:pages`).
- **Server**: Hono Worker API only (`pnpm deploy:worker`). No SPA assets binding.
- Users can run their own Worker (R2 + secrets + domain) and point the shared client at it.

## Routing (Worker)

- The Worker is a first-party API served by Hono (`src/server/app.ts`) organized into
  `config/`, `core/`, `services/`, and feature `modules/` (`health`, `r2`, `buckets`, `cdn`).
- `GET /` is a plain-text health check; `GET /healthz` returns JSON `{ ok, db }`.
- `/api/r2/*` is the stateless R2 object API (text errors). It supports
  `GET /api/r2/bindings`, `PATCH /api/r2` (list with `prefix`/`delimiter`/`cursor`/`limit`),
  and `GET|HEAD|PUT|DELETE /api/r2/:key`.
- A binding can be selected with the `/api/r2/bucket/:bindingName/...` path scope.
- `/api/buckets/*` is the optional D1 bucket control-plane & signed-link API (JSON errors;
  returns `501` if `DB` is not bound).
- `GET|HEAD /cdn/:key` is the public, read-only short alias for the default
  bucket in single-bucket mode.
- `GET|HEAD /cdn/:bindingName/:key` is the public, read-only short alias for
  explicit bucket selection in multi-bucket mode (e.g. `/cdn/BUCKET_A/tmp/pfp.webp`).
  Writes/listing stay on `/api/r2`.
- `/api/{me,check,uploads,drafts,api-keys}`, `/cli/auth`, and `/d/*` are the
  postplan@0.0.6-compatible publishing module (`modules/publish`). It needs `DB`
  (migration `0002_publish.sql`) and the private `DRAFTS` R2 binding, else `501`.
  Only `AUTH_KEY_SECRET` may mint/revoke `pp_...` publish keys.
- `DRAFTS` is a reserved binding (`RESERVED_R2_BINDINGS`): never reachable via
  `/api/r2`, `/cdn`, or `/api/buckets`; reports are served only through `/d/*`.
- Authenticated routes accept either `Authorization: Bearer <key>` or `x-api-key: <key>`.
- Hono URL-decodes path params automatically; do not call `decodeURIComponent`
  on `:key`/`:bindingName` params (it would double-decode).

## Bucket Names

- Binding names are the stable identifiers used in URLs. They may be any case and
  may include hyphens (e.g. `BUCKET_A`, `my-super-bucket`) and are resolved via
  `env[bindingName]`.
- The R2 binding object on `env` does NOT expose its underlying `bucket_name`, so
  friendly labels shown in the UI come from a build-time generated map.
- `scripts/generateBucketNames.mjs` reads `r2_buckets` from `wrangler.jsonc` and
  writes `src/server/generated/bucketNames.ts` (`BUCKET_NAMES`). Run via
  `pnpm gen:bindings`; `build:worker` and `wr:dev` run it automatically so the map never
  drifts from `wrangler.jsonc`. `pnpm build:worker-bundle` (`scripts/buildWorkerBundle.mjs`)
  temporarily emits an empty map and restores the tracked file so personal bucket names
  never leak into public `worker.js` releases.

## Local Worker

- `src/server/index.ts` is the API endpoint Worker.
- It expects `DEFAULT_BUCKET_BINDING` or an R2 binding named `R2_BUCKET` or `BUCKET_A`.
- It expects `AUTH_KEY_SECRET` in `.dev.vars` for local auth.

## Commands

- Install: `pnpm install`
- UI dev: `pnpm dev`
- Worker dev: `pnpm wr:dev`
- Typecheck: `pnpm typecheck`
- Server tests: `pnpm test:server`
- Build client: `pnpm build:client` (alias: `pnpm build`)
- SEO checks: `pnpm test:seo`
- Worker bundle: `pnpm build:worker-bundle`
- Deploy Worker: `pnpm deploy:worker`
- Deploy Pages: `pnpm deploy:pages`

## Rules

- Keep dependencies pinned.
- Use Tailwind CSS v4 for UI styling.
- Keep docs lean and direct.
- Update `CHANGELOG.md` and bump the version in `package.json` for notable changes and PRs.
- If something is constant or is changeable like a timeout of iteration number, it should be defined in `constants.ts`.
- Types should be defined in `types/` folder.
- If something is reusable logical unit, it should be defined in `lib/` folder.
- Move all the utility functions to `utils/` folder.
- Don't clutter a single file with too many functions, move them to their respective folder (ex: `config/`, `core/`, `services/`, `modules/`, `utils/`).
