import { sanitizeKey } from "../../../shared/utils/objectKeys";
import type { AppContext } from "../../types";
import { ApiError } from "../errors";

export { encodeKey } from "../../../shared/utils/objectKeys";

/** Validates and normalizes an object key using the shared key policy. */
export function sanitizeObjectKey(value: string): string {
  try {
    return sanitizeKey(value);
  } catch {
    throw new ApiError(400, "Object key is invalid");
  }
}

/**
 * Extracts and normalizes `:key` while preserving the exact trailing slash
 * stripped by Hono's `strict: false` router. When the request pathname ends
 * with a literal `/`, Hono always strips exactly one trailing slash from the
 * matched `:key` param (even for keys like `reports//` or `reports%2F/`).
 */
export function resolveObjectKeyFromRequest(c: AppContext, rawKey: string): string {
  const hasTrailingSlash = new URL(c.req.url).pathname.endsWith("/");
  return sanitizeObjectKey(hasTrailingSlash ? `${rawKey}/` : rawKey);
}
