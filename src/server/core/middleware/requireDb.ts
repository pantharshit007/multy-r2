import type { MiddlewareHandler } from "hono";
import type { AppContext, AppEnv } from "../../types";
import { ApiError } from "../errors";

/**
 * Ensures the optional D1 `DB` binding is configured before running control-plane
 * handlers, returning a clean 501 instead of an unhandled TypeError.
 */
export const requireDb: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.env.DB) {
    throw new ApiError(501, "D1 database binding 'DB' is not configured on this Worker");
  }
  c.set("db", c.env.DB);
  await next();
};

/** Retrieves the verified D1 database attached by {@link requireDb}. */
export function getRequiredDb(c: AppContext): D1Database {
  const db = c.get("db") ?? c.env.DB;
  if (!db) {
    throw new ApiError(501, "D1 database binding 'DB' is not configured on this Worker");
  }
  return db;
}
