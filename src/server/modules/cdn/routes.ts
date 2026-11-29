import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getOrHeadCdnObjectHandler } from "./handlers";

/**
 * Public, read-only short alias for serving R2 objects. Mounted at `/cdn`.
 *
 *   GET|HEAD /cdn/:bindingName/:key   explicit binding (e.g. `/cdn/BUCKET_A/tmp/pfp.webp`)
 *   GET|HEAD /cdn/:key                default bucket (e.g. `/cdn/2026/photo.png`)
 */
export const cdnRoutes = new Hono<AppEnv>({ strict: false });

// Hono dispatches HEAD through GET; `getOrHeadCdnObjectHandler` branches on
// `c.req.method` so HEAD calls `bucket.head()` directly.
cdnRoutes.get("/:bindingName/:key{.+}", getOrHeadCdnObjectHandler);
cdnRoutes.get("/:key{.+}", getOrHeadCdnObjectHandler);
