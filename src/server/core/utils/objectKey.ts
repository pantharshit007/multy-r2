import type { AppContext } from "../../types";
import { ApiError } from "../errors";

export { encodeKey } from "../../../shared/utils/objectKeys";

/** Validates and normalizes an object key, rejecting empty or path-traversal keys. */
export function sanitizeObjectKey(value: string): string {
  const key = value.replace(/^\/+/, "").trim();
  if (!key || key === "." || key.includes("..")) {
    throw new ApiError(400, "Object key is invalid");
  }
  return key;
}

/**
 * Extracts and normalizes `:key` while preserving a trailing slash from the
 * original request pathname (Hono's non-strict router strips trailing slashes,
 * which are meaningful for R2 folder placeholder keys).
 */
export function resolveObjectKeyFromRequest(c: AppContext, rawKey: string): string {
  const key = sanitizeObjectKey(rawKey);
  const hasTrailingSlash = new URL(c.req.url).pathname.endsWith("/");
  return hasTrailingSlash && !key.endsWith("/") ? `${key}/` : key;
}
