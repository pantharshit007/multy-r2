import type { MiddlewareHandler } from "hono";
import { API_KEY_HEADER } from "../../../shared/constants";
import { AUTHORIZATION_HEADER, BEARER_PREFIX } from "../../config/constants";
import type { AppContext, AppEnv, AuthContext } from "../../types";
import { ApiError } from "../errors";
import { constantTimeEqual } from "../utils/crypto";

interface ExtractedCredential {
  scheme: AuthContext["scheme"];
  token: string;
}

/**
 * Collects all candidate credentials from `Authorization: Bearer <token>` and
 * `x-api-key` so a stale/proxy `Authorization` header never masks a valid
 * `x-api-key` (or vice versa).
 */
export function extractAuthCredentials(request: Request): ExtractedCredential[] {
  const credentials: ExtractedCredential[] = [];

  const authorization = request.headers.get(AUTHORIZATION_HEADER);
  if (authorization && authorization.toLowerCase().startsWith(BEARER_PREFIX.toLowerCase())) {
    const token = authorization.slice(BEARER_PREFIX.length).trim();
    if (token) credentials.push({ scheme: "bearer", token });
  }

  const apiKey = request.headers.get(API_KEY_HEADER)?.trim();
  if (apiKey) credentials.push({ scheme: "api-key", token: apiKey });

  return credentials;
}

/** Verifies the request against `AUTH_KEY_SECRET` and sets `c.var.auth`. */
export function assertAuthorized(c: AppContext): AuthContext {
  const secret = c.env.AUTH_KEY_SECRET;
  if (!secret) {
    throw new ApiError(500, "AUTH_KEY_SECRET must be configured on this Worker");
  }

  const matched = extractAuthCredentials(c.req.raw).find((credential) =>
    constantTimeEqual(credential.token, secret),
  );
  if (!matched) {
    throw new ApiError(401, "Unauthorized");
  }

  const auth: AuthContext = { scheme: matched.scheme, isBootstrap: true };
  c.set("auth", auth);
  return auth;
}

/**
 * Authenticates requests against `AUTH_KEY_SECRET` via either
 * `Authorization: Bearer <token>` or `x-api-key: <token>`.
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  assertAuthorized(c);
  await next();
};
