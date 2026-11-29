import { Hono } from "hono";
import { BUCKET_SCOPE_BASE } from "../../config/constants";
import { requireAuth } from "../../core/middleware/auth";
import type { AppEnv } from "../../types";
import {
  deleteObjectHandler,
  getOrHeadObjectHandler,
  healthCheckHandler,
  listBindingsHandler,
  listObjectsHandler,
  putObjectHandler,
} from "./handlers";

function defineBucketObjectRoutes(app: Hono<AppEnv>): void {
  app.get("/", healthCheckHandler);
  app.patch("/", requireAuth, listObjectsHandler);
  // Hono dispatches HEAD through GET; `getOrHeadObjectHandler` branches on
  // `c.req.method` to enforce auth and call `bucket.head()` on HEAD.
  app.get("/:key{.+}", getOrHeadObjectHandler);
  app.put("/:key{.+}", requireAuth, putObjectHandler);
  app.delete("/:key{.+}", requireAuth, deleteObjectHandler);
}

/**
 * Stateless R2 object API. Mounted at `/api/r2`.
 *
 *   GET    /api/r2/bindings                      list R2 bindings (auth; optional `?probe=true`)
 *   GET    /api/r2                               health check (default bucket)
 *   PATCH  /api/r2                               list objects (auth; supports prefix, delimiter, cursor, limit)
 *   GET    /api/r2/:key                          download object (public)
 *   HEAD   /api/r2/:key                          object metadata (auth)
 *   PUT    /api/r2/:key                          upload/replace object (auth; supports If-None-Match: *)
 *   DELETE /api/r2/:key                          delete object (auth)
 *   ...and the same bucket routes under `/api/r2/bucket/:bindingName`.
 */
export const r2Routes = new Hono<AppEnv>({ strict: false });

// Worker-wide binding discovery (static path takes precedence over default-scope `/:key`).
r2Routes.get("/bindings", requireAuth, listBindingsHandler);

// Explicit per-binding scope: `/api/r2/bucket/:bindingName/...`
const scopedBucketRoutes = new Hono<AppEnv>({ strict: false });
defineBucketObjectRoutes(scopedBucketRoutes);
r2Routes.route(BUCKET_SCOPE_BASE, scopedBucketRoutes);

// Default bucket scope: `/api/r2/...`
defineBucketObjectRoutes(r2Routes);
