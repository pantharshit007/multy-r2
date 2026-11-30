# Changelog

All notable changes to this project will be documented in this file.

## [0.3.0] - 2026-11-30

### Added
- postplan@0.0.6-compatible publishing module (`src/server/modules/publish/`): the stock `postplan` CLI can `check`, `upload` (single file or multi-page folder), `list`, `download`, and `favorite` against this Worker via `POSTPLAN_API_URL`.
- `/api/me`, `/api/check`, `/api/uploads`, `/api/drafts[/:ref[/source|/favorite|/disable]]`, `/api/api-keys[/:id/revoke]`, `/cli/auth`, and the CSP-sandboxed `/d/*` report viewer (with multi-page trailing-slash redirects and `Cache-Control: no-store`).
- D1 migration `0002_publish.sql` (accounts, API keys, drafts, versions, pages, upload events) seeding the Worker-owner account.
- Private `DRAFTS` R2 binding (`multy-drafts`) for report HTML; every publishing route returns `501` when `DB` or `DRAFTS` is unbound.
- Workers-native HTML policy (`parse5` + Web Crypto) matching postplan@0.0.6 validation, capped at 2 MiB / 50 pages / 100,000 tags plus attributes per upload (checked before parsing to bound isolate memory).
- Publish test suite (`scripts/testPublish.mjs`, run by `pnpm test:server`) against local D1/R2 via `getPlatformProxy`.

### Security
- Reserved `DRAFTS` binding (`RESERVED_R2_BINDINGS`) across `/api/r2` (including health), `/cdn` (prefix blocked with `404`), `/api/buckets` bucket records, `DEFAULT_BUCKET_BINDING`, binding discovery, and `generateBucketNames.mjs`.
- Only `AUTH_KEY_SECRET` can mint or revoke `pp_...` publish keys; publish keys cannot use `/api/r2` or `/api/buckets`.

### Fixed
- `GET /healthz?probe=true` returns `503 { ok: false }` instead of `500` when the D1 probe fails.

## [0.2.0] - 2026-11-29

### Architecture
- Modularized `src/server/` into `config/`, `core/`, `services/` (`r2Bindings`, `r2Objects`, `signedLinks`), and disjoint route `modules/` (`health`, `r2`, `buckets`, `cdn`).
- Unified root CORS, error normalization, and `404` handling in `src/server/app.ts`.
- Narrowed the D1 bucket control-plane API from `/api` to `/api/buckets` and guarded optional `DB` usage with `501` responses (after auth).
- Moved `DEFAULT_UPLOAD_SETTINGS` from `src/shared/types/upload.ts` to `src/shared/constants/index.ts`.

### Added
- `GET /healthz` JSON liveness endpoint (`?probe=true` runs a D1 `SELECT 1` probe when `DB` is bound).
- Dual authentication (`Authorization: Bearer` and `x-api-key`) across authenticated Worker routes, with `authorization` and `if-none-match` allowed in CORS.
- `DEFAULT_BUCKET_BINDING` env var for explicit default-bucket selection on unscoped `/api/r2` and `/cdn` routes.
- `prefix`, `delimiter`, and `limit` query parameters on `PATCH /api/r2` object listings.
- Conditional `If-None-Match: *` (`412`) and optional JSON metadata (`Accept: application/json`) on `PUT /api/r2/:key`.
- Random alphanumeric object-key generator button (retry icon) next to `Edit` in `UploadBox`.
- Automated server & upload test suite (`pnpm test:server` via `scripts/testServer.mjs`).
- Isolated release bundle builder (`scripts/buildWorkerBundle.mjs`) so public `worker.js` releases never leak local `wrangler.jsonc` bucket names.

### Fixed
- **Issue #19:** Fixed Cloudflare Pages `/buckets/*` refresh redirecting to `/workspace` (`308`) by updating `public/_redirects` to `/buckets/* /workspace 200`.
- Fixed Hono `HEAD`-via-`GET` routing so `HEAD /api/r2/:key` enforces auth and both `/api/r2` and `/cdn` `HEAD` requests call `bucket.head()` instead of `bucket.get()`.
- Fixed `/cdn` returning `400` on valid default-bucket folders starting with digits or dots (e.g. `/cdn/2026/photo.png`, `/cdn/v1.0/app.txt`).
- Fixed trailing-slash and double-slash key preservation across `/api/r2`, `/cdn`, and `/api/buckets` (delete, private-link, and signed download).
- Unified object key sanitization to reject `.`/`..` path traversal segments without blocking valid filenames like `report..final.txt`.
- Stopped `GET /api/r2/bindings` from running billable Class A `list` probes by default (opt-in via `?probe=true`).
- Added `X-Content-Type-Options: nosniff` and `Content-Length` headers on R2 object responses.
- Fixed client image upload naming rewriting extensions to `.webp` even when both image compression and EXIF removal were disabled.
- Fixed JSON `{ error }` response parsing in `src/client/api/admin.ts`.

## [0.1.4] - 2026-08-10

- Dashboard UI refresh, page-wide file drop, searchable folder picker, SEO prerendering, and Worker bundle release workflow.
