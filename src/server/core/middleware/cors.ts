import type { MiddlewareHandler } from "hono";
import { CORS_ALLOWED_HEADERS, CORS_ALLOWED_METHODS, CORS_MAX_AGE_SECONDS } from "../../config/constants";

const ALLOW_METHODS = CORS_ALLOWED_METHODS.join(", ");
const ALLOW_HEADERS = CORS_ALLOWED_HEADERS.join(", ");

/**
 * Open CORS for the shared Multy Pages UI and CLI/browser clients talking to
 * user Workers. Reflects the request Origin when present; falls back to `*`.
 *
 * Applied manually (not `hono/cors`) so headers are guaranteed on preflight,
 * success, error, and 404 responses alike.
 */
export function applyCorsHeaders(headers: Headers, requestOrigin: string | undefined): void {
  headers.set("Access-Control-Allow-Origin", requestOrigin && requestOrigin.length > 0 ? requestOrigin : "*");
  headers.set("Access-Control-Allow-Methods", ALLOW_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOW_HEADERS);
  headers.set("Access-Control-Max-Age", String(CORS_MAX_AGE_SECONDS));
  const vary = headers.get("Vary");
  if (!vary) {
    headers.set("Vary", "Origin");
  } else if (
    !vary
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .includes("origin")
  ) {
    headers.append("Vary", "Origin");
  }
}

export const corsMiddleware: MiddlewareHandler = async (c, next) => {
  const requestOrigin = c.req.header("Origin");

  if (c.req.method === "OPTIONS") {
    const headers = new Headers();
    applyCorsHeaders(headers, requestOrigin);
    return new Response(null, { status: 204, headers });
  }

  await next();
  applyCorsHeaders(c.res.headers, requestOrigin);
};
