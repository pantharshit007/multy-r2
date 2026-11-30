import { Hono } from "hono";
import {
  BUCKETS_API_PREFIX,
  HEALTHZ_PATH,
  PUBLIC_ALIAS_PREFIX,
  R2_API_PREFIX,
} from "./config/constants";
import { normalizeError } from "./core/errors";
import { applyCorsHeaders, corsMiddleware } from "./core/middleware/cors";
import { bucketsRoutes } from "./modules/buckets/routes";
import { cdnRoutes } from "./modules/cdn/routes";
import { healthRoutes } from "./modules/health/routes";
import { publishRoutes } from "./modules/publish/routes";
import { r2Routes } from "./modules/r2/routes";
import type { AppEnv } from "./types";

/**
 * Determines whether a path expects JSON error bodies (`{ error }`) vs plain
 * text. All `/api/*` control-plane/CLI routes and `/healthz` use JSON; the
 * legacy `/api/r2/*` object API and public `/cdn/*` aliases return plain text.
 */
function expectsJsonError(pathname: string): boolean {
  if (pathname === HEALTHZ_PATH) return true;
  if (pathname === R2_API_PREFIX || pathname.startsWith(`${R2_API_PREFIX}/`)) return false;
  return pathname === "/api" || pathname.startsWith("/api/");
}

/**
 * Root Multy R2 Worker app (API only; the SPA is hosted separately on Pages).
 *
 * Route manifest (all prefixes are disjoint — zero mount-order traps):
 *  - `GET /`, `GET /healthz`  → health & liveness (`modules/health`)
 *  - `/api/r2/*`              → stateless R2 object API (`modules/r2`)
 *  - `/api/buckets/*`         → D1 bucket control plane & signed links (`modules/buckets`)
 *  - `/cdn/*`                 → public read-only R2 aliases (`modules/cdn`)
 *  - `/api/{me,check,uploads,drafts,api-keys}`, `/cli/auth`, `/d/*`
 *                             → postplan-compatible publishing (`modules/publish`)
 */
export const app = new Hono<AppEnv>({ strict: false });

app.use("*", corsMiddleware);

app.onError((error, c) => {
  const { status, message } = normalizeError(error);
  const response = expectsJsonError(c.req.path)
    ? c.json({ error: message }, status)
    : c.text(message, status);
  applyCorsHeaders(response.headers, c.req.header("Origin"));
  return response;
});

app.notFound((c) => {
  const response = expectsJsonError(c.req.path)
    ? c.json({ error: "API route not found" }, 404)
    : c.text("Route not found", 404);
  applyCorsHeaders(response.headers, c.req.header("Origin"));
  return response;
});

app.route("/", healthRoutes);
app.route(R2_API_PREFIX, r2Routes);
app.route(BUCKETS_API_PREFIX, bucketsRoutes);
app.route(PUBLIC_ALIAS_PREFIX, cdnRoutes);
app.route("/", publishRoutes);
