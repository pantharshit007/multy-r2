export interface Env {
  /** Optional D1 database for the `/api/buckets` control plane. */
  DB?: D1Database;
  /** API key secret accepted via `x-api-key` or `Authorization: Bearer`. */
  AUTH_KEY_SECRET?: string;
  /** HMAC signing secret for private signed object links. */
  PRIVATE_LINK_SECRET?: string;
  /** Optional private R2 bucket for published report HTML (served only via `/d/*`). */
  DRAFTS?: R2Bucket;
  /** Optional explicit default R2 binding name for single-bucket `/api/r2` and `/cdn` routes. */
  DEFAULT_BUCKET_BINDING?: string;
  /** User-configured R2 bucket bindings attached in wrangler.jsonc or dashboard. */
  [binding: string]: unknown;
}
