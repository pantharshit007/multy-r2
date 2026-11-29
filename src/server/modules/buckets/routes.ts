import { Hono } from "hono";
import { requireAuth } from "../../core/middleware/auth";
import { requireDb } from "../../core/middleware/requireDb";
import type { AppEnv } from "../../types";
import {
  createBucketHandler,
  createPrivateLinkHandler,
  deleteBucketHandler,
  deleteBucketObjectHandler,
  getSignedObjectHandler,
  listBucketObjectsHandler,
  listBucketsHandler,
  updateBucketHandler,
  uploadBucketObjectHandler,
} from "./handlers";

/**
 * D1-backed bucket control-plane API. Mounted strictly at `/api/buckets`
 * so other `/api/*` namespaces remain cleanly separated.
 *
 *   GET    /api/buckets/:bucketId/signed/:key        public HMAC-signed object download
 *   GET    /api/buckets                              list bucket records (auth)
 *   POST   /api/buckets                              create bucket record (auth)
 *   PATCH  /api/buckets/:bucketId                    update bucket record (auth)
 *   DELETE /api/buckets/:bucketId                    delete bucket record (auth)
 *   GET    /api/buckets/:bucketId/objects            list bound bucket objects (auth)
 *   POST   /api/buckets/:bucketId/upload             multipart form upload (auth)
 *   DELETE /api/buckets/:bucketId/objects/:key       delete object (auth)
 *   GET    /api/buckets/:bucketId/private-link/:key  mint HMAC signed link (auth)
 */
export const bucketsRoutes = new Hono<AppEnv>({ strict: false });

// Public: signed private-link reader (validated by HMAC signature, not API key).
bucketsRoutes.get("/:bucketId/signed/:key{.+}", requireDb, getSignedObjectHandler);

// Authenticate before checking DB availability so unauthenticated callers never
// receive 501 config details instead of 401.
bucketsRoutes.use("*", requireAuth, requireDb);

bucketsRoutes.get("/", listBucketsHandler);
bucketsRoutes.post("/", createBucketHandler);
bucketsRoutes.patch("/:bucketId", updateBucketHandler);
bucketsRoutes.delete("/:bucketId", deleteBucketHandler);
bucketsRoutes.get("/:bucketId/objects", listBucketObjectsHandler);
bucketsRoutes.post("/:bucketId/upload", uploadBucketObjectHandler);
bucketsRoutes.delete("/:bucketId/objects/:key{.+}", deleteBucketObjectHandler);
bucketsRoutes.get("/:bucketId/private-link/:key{.+}", createPrivateLinkHandler);
