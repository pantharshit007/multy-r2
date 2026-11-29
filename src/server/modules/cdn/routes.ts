import { Hono } from "hono";
import type { AppEnv } from "../../types";
import { getCdnObjectHandler, headCdnObjectHandler } from "./handlers";

/**
 * Public, read-only short alias for serving R2 objects. Mounted at `/cdn`.
 *
 *   GET|HEAD /cdn/:bindingName/:key   explicit binding (e.g. `/cdn/BUCKET_A/tmp/pfp.webp`)
 *   GET|HEAD /cdn/:key                default bucket (e.g. `/cdn/2026/photo.png`)
 */
export const cdnRoutes = new Hono<AppEnv>({ strict: false });

cdnRoutes.get("/:bindingName/:key{.+}", getCdnObjectHandler);
cdnRoutes.on("HEAD", "/:bindingName/:key{.+}", headCdnObjectHandler);
cdnRoutes.get("/:key{.+}", getCdnObjectHandler);
cdnRoutes.on("HEAD", "/:key{.+}", headCdnObjectHandler);
