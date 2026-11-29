import type { MiddlewareHandler } from "hono";
import { API_KEY_HEADER } from "../../../shared/constants";
import { AUTHORIZATION_HEADER, BEARER_PREFIX } from "../../config/constants";
import type { AppEnv, AuthContext } from "../../types";
import { ApiError } from "../errors";
import { constantTimeEqual } from "../utils/crypto";

interface ExtractedCredential {
  scheme: AuthContext["scheme"];
  token: string;
}

/**
 * Extracts a credential from either `Authorization: Bearer <token>` (CLI /
 * standard HTTP clients) or `x-api-key` (Multy Pages SPA).
 */
export function extractAuthCredential(request: Request): ExtractedCredential | null {
  const authorization = request.headers.get(AUTHORIZATION_HEADER);
  if (authorization && authorization.toLowerCase().startsWith(BEARER_PREFIX.toLowerCase())) {
    const token = authorization.slice(BEARER_PREFIX.length).trim();
    if (token) return { scheme: "bearer", token };
  }

  const apiKey = request.headers.get(API_KEY_HEADER)?.trim();
  if (apiKey) return { scheme: "api-key", token: apiKey };

  return null;
}

/**
 * Authenticates requests against `AUTH_KEY_SECRET` via either
 * `Authorization: Bearer <token>` or `x-api-key: <token>`.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.env.AUTH_KEY_SECRET) {
    throw new ApiError(500, "AUTH_KEY_SECRET must be configured on this Worker");
  }

  const credential = extractAuthCredential(c.req.raw);
  if (!credential || !constantTimeEqual(credential.token, c.env.AUTH_KEY_SECRET)) {
    throw new ApiError(401, "Unauthorized");
  }

  c.set("auth", { scheme: credential.scheme, isBootstrap: true });
  await next();
};
