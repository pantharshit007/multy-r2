// Route prefixes
export { R2_API_PREFIX, PUBLIC_ALIAS_PREFIX } from "../../shared/constants";
export const HEALTHZ_PATH = "/healthz";
export const BUCKETS_API_PREFIX = "/api/buckets";
export const BUCKET_SCOPE_BASE = "/bucket/:bindingName";
/** Public, CSP-sandboxed viewer for published reports (`/d/:ref/...`). */
export const DRAFT_VIEWER_PREFIX = "/d";

// CORS
export const CORS_ALLOWED_METHODS = ["GET", "HEAD", "PUT", "POST", "PATCH", "DELETE", "OPTIONS"] as const;
export const CORS_ALLOWED_HEADERS = ["content-type", "x-api-key", "authorization", "if-none-match"] as const;
export const CORS_MAX_AGE_SECONDS = 86_400;

// Auth
export const AUTHORIZATION_HEADER = "authorization";
export const BEARER_PREFIX = "Bearer ";

// Object list limits
export const DEFAULT_ADMIN_LIST_LIMIT = 100;
export const DEFAULT_R2_LIST_LIMIT = 1000;
export const MIN_OBJECT_LIST_LIMIT = 1;
export const MAX_OBJECT_LIST_LIMIT = 1000;

// Private link TTLs
export const MIN_PRIVATE_LINK_TTL_SECONDS = 60;
export const MAX_PRIVATE_LINK_TTL_SECONDS = 604_800;
export const SIGNED_OBJECT_CACHE_CONTROL = "private, max-age=0";

// R2 bindings & buckets
export const DEFAULT_R2_BINDING_NAMES = ["R2_BUCKET", "BUCKET_A"] as const;
/** Private R2 binding holding published report HTML; only served through `/d/*`. */
export const DRAFTS_BINDING_NAME = "DRAFTS";
/**
 * Bindings that must never be reachable through `/api/r2`, `/cdn`, or
 * `/api/buckets` (keep in sync with `scripts/generateBucketNames.mjs`).
 */
export const RESERVED_R2_BINDINGS: readonly string[] = [DRAFTS_BINDING_NAME];
export const R2_PROBE_LIMIT = 1;
export const DEFAULT_BUCKET_ACCESS_MODE = "public" as const;
export const DEFAULT_BUCKET_SORT_ORDER = 0;
export const ACCESS_MODES = ["public", "private", "signed-link"] as const;

// Publishing (postplan@0.0.6-compatible)
/** Combined HTML budget per upload. Kept conservative for the 128 MiB Worker isolate. */
export const MAX_PUBLISH_HTML_BYTES = 2 * 1024 * 1024;
export const MAX_PUBLISH_PAGES = 50;
/** JSON can spend up to 6 bytes per HTML byte (`\uXXXX` escapes) plus metadata overhead. */
export const MAX_PUBLISH_BODY_BYTES = MAX_PUBLISH_HTML_BYTES * 6 + 1024 * 1024;
/** Cap for small JSON control bodies (favorite, disable, API key name). */
export const MAX_CONTROL_BODY_BYTES = 64 * 1024;
export const MAX_HTML_NESTING_DEPTH = 512;
/**
 * Max tags + attributes per upload. parse5 memory scales with these (not bytes):
 * ~100k tokens peak around 45 MiB with source locations.
 */
export const MAX_HTML_MARKUP_TOKENS = 100_000;
export const MAX_PAGE_PATH_LENGTH = 200;
export const MAX_PAGE_PATH_SEGMENTS = 6;
export const MAX_TITLE_LENGTH = 140;
export const MAX_DESCRIPTION_LENGTH = 1000;
export const MAX_METADATA_TEXT_LENGTH = 255;
export const MAX_LONG_TEXT_LENGTH = 1000;
export const DRAFT_ID_LENGTH = 12;
export const INTERNAL_ID_LENGTH = 20;
export const DRAFT_ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
export const INTERNAL_ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const DRAFT_ID_PATTERN = /^[a-z0-9]{12}$/;
/** Custom URLs: 3-40 chars of a-z, 0-9, and inner hyphens (postplan@0.0.6 rules). */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "admin", "api", "app", "assets", "auth", "blog", "cdn", "cli", "d", "dashboard",
  "docs", "files", "help", "login", "mail", "postplan", "raw", "signin", "static",
  "status", "support", "www",
]);
/** Multi-page path segments, and first segments taken by `/v/<n>`, `/raw`, and service routes. */
export const PAGE_SEGMENT_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
export const RESERVED_PAGE_ROOTS: ReadonlySet<string> = new Set([
  "v", "raw", "api", "healthz", "favicon.ico", "favicon.png", "favicon.svg",
]);
export const VERSION_NUMBER_PATTERN = /^[1-9]\d{0,8}$/;
export const API_KEY_TOKEN_PREFIX = "pp_";
export const API_KEY_TOKEN_BYTES = 32;
export const BOOTSTRAP_ACCOUNT_ID = "acct_bootstrap";
export const BOOTSTRAP_API_KEY_ID = "key_bootstrap";
export const DEFAULT_API_KEY_NAME = "CLI API Key";
export const DEFAULT_DRAFT_TITLE = "Untitled Draft";
export const DEFAULT_DISABLE_REASON = "Disabled by owner.";
export const CUSTOM_URLS_FLAG = "custom-urls";
export const PUBLISH_CACHE_CONTROL = "no-store";
export const PUBLISH_HTML_CONTENT_TYPE = "text/html; charset=utf-8";
/** What scripted drafts cannot do, reported by `/api/check` (mirrors postplan@0.0.6). */
export const SANDBOX_LIMITS = [
  "script src (external scripts)",
  "fetch, XHR, WebSocket, and EventSource",
  "localStorage, sessionStorage, indexedDB, and cookies",
  "alert, confirm, and prompt",
  "workers",
  "forms",
  "iframes, embeds, and objects",
  "meta refresh",
] as const;
export const EXTERNAL_ASSETS_DESCRIPTION = "https images, video, audio, fonts, and stylesheets";

// Messages
export const HEALTH_CHECK_MESSAGE = "Multy R2 endpoint worker is running";
export const CLI_AUTH_MESSAGE = [
  "Multy R2 publishing does not use browser sign-in.",
  "",
  "Paste one of these at the `postplan auth login` prompt (or set POSTPLAN_API_KEY):",
  "  - this Worker's AUTH_KEY_SECRET, or",
  "  - a publish key minted with: POST /api/api-keys (Authorization: Bearer <AUTH_KEY_SECRET>)",
].join("\n");
