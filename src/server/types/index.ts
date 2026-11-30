import type { Context } from "hono";
import type { Env } from "../env";
import type { PublishPrincipal } from "./publish";

export type * from "./publish";

/** Authenticated principal attached to request context by auth middleware. */
export interface AuthContext {
  scheme: "bearer" | "api-key";
  isBootstrap: boolean;
}

/**
 * Shared Hono type environment for every app, middleware, and handler.
 * `Bindings` are Cloudflare Worker bindings on `c.env`.
 * `Variables` hold request-scoped values set by middleware (e.g. `auth`, `db`).
 */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    auth?: AuthContext;
    db?: D1Database;
    drafts?: R2Bucket;
    publisher?: PublishPrincipal;
  };
}

/** Convenience alias for a request handler bound to {@link AppEnv}. */
export type AppContext = Context<AppEnv>;

export interface ListR2ObjectsOptions {
  prefix?: string;
  delimiter?: string;
  cursor?: string;
  limit: number;
}

export interface ListedR2ObjectItem {
  key: string;
  size: number;
  uploaded: string | null;
  etag: string;
  httpEtag: string;
  contentType: string | null;
  isFolder: boolean;
}

export interface ListedR2ObjectsResult {
  objects: ListedR2ObjectItem[];
  truncated: boolean;
  cursor: string | null;
  delimitedPrefixes: string[];
}
