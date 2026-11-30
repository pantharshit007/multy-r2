import type { MiddlewareHandler } from "hono";
import { BOOTSTRAP_API_KEY_ID } from "../../config/constants";
import { ApiError } from "../../core/errors";
import { extractAuthCredentials } from "../../core/middleware/auth";
import { constantTimeEqual, sha256Hex } from "../../core/utils/crypto";
import type { AppContext, AppEnv, PublishPrincipal } from "../../types";
import { findPrincipalByKeyHash, findPrincipalByKeyId, touchApiKey } from "./repository";

const INVALID_KEY_MESSAGE = "Missing or invalid API key. Run `postplan auth login`, then try again.";
const MISSING_DB_MESSAGE = "D1 database binding 'DB' is not configured on this Worker";
const MISSING_BOOTSTRAP_MESSAGE = "Publishing tables are missing; apply D1 migrations (0002_publish.sql)";

/**
 * Resolves the publishing principal from `Authorization: Bearer` or `x-api-key`:
 *  - `AUTH_KEY_SECRET` authenticates as the Worker owner's bootstrap key, which
 *    alone may mint and revoke API keys.
 *  - Any other token is looked up as a minted `pp_...` key by SHA-256 hash.
 * Returns null when no credential is valid. Throws 501 only for a verified
 * `AUTH_KEY_SECRET` caller, so unauthenticated callers never learn config details.
 */
async function resolvePrincipal(c: AppContext): Promise<PublishPrincipal | null> {
  const credentials = extractAuthCredentials(c.req.raw);
  if (!credentials.length) return null;

  const secret = c.env.AUTH_KEY_SECRET;
  const db = c.env.DB;

  if (secret && credentials.some((credential) => constantTimeEqual(credential.token, secret))) {
    if (!db) throw new ApiError(501, MISSING_DB_MESSAGE);
    const principal = await findPrincipalByKeyId(db, BOOTSTRAP_API_KEY_ID);
    if (!principal) throw new ApiError(501, MISSING_BOOTSTRAP_MESSAGE);
    c.set("db", db);
    return principal;
  }

  if (!db) return null;
  for (const credential of credentials) {
    const principal = await findPrincipalByKeyHash(db, await sha256Hex(credential.token));
    if (principal) {
      // Usage tracking is best-effort; it must never block a valid key.
      await touchApiKey(db, principal.apiKeyId, new Date().toISOString()).catch((error) => {
        console.error("Could not update api_keys.last_used_at:", error);
      });
      c.set("db", db);
      return principal;
    }
  }
  return null;
}

/** Requires a valid publishing key and attaches `c.var.publisher` and `c.var.db`. */
export const requirePublisher: MiddlewareHandler<AppEnv> = async (c, next) => {
  const principal = await resolvePrincipal(c);
  if (!principal) throw new ApiError(401, INVALID_KEY_MESSAGE);
  c.set("publisher", principal);
  await next();
};

/** Attaches `c.var.publisher` when a valid key is present; anonymous otherwise. */
export const optionalPublisher: MiddlewareHandler<AppEnv> = async (c, next) => {
  const principal = await resolvePrincipal(c);
  if (principal) c.set("publisher", principal);
  await next();
};

/** Key management is limited to `AUTH_KEY_SECRET` so a leaked publish key cannot mint or revoke keys. */
export const requireBootstrapPublisher: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!getPublisher(c).isBootstrap) {
    throw new ApiError(403, "Only AUTH_KEY_SECRET can manage API keys");
  }
  await next();
};

export function getPublisher(c: AppContext): PublishPrincipal {
  const publisher = c.get("publisher");
  if (!publisher) throw new ApiError(401, INVALID_KEY_MESSAGE);
  return publisher;
}
