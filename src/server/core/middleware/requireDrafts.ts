import type { MiddlewareHandler } from "hono";
import { DRAFTS_BINDING_NAME } from "../../config/constants";
import { isR2Bucket } from "../../services/r2Bindings";
import type { AppContext, AppEnv } from "../../types";
import { ApiError } from "../errors";

const NOT_CONFIGURED_MESSAGE = `R2 binding '${DRAFTS_BINDING_NAME}' is not configured on this Worker`;

/**
 * Ensures the optional private `DRAFTS` R2 binding is configured before running
 * publishing handlers, returning a clean 501 instead of an unhandled TypeError.
 */
export const requireDrafts: MiddlewareHandler<AppEnv> = async (c, next) => {
  const drafts = c.env[DRAFTS_BINDING_NAME];
  if (!isR2Bucket(drafts)) {
    throw new ApiError(501, NOT_CONFIGURED_MESSAGE);
  }
  c.set("drafts", drafts);
  await next();
};

/** Retrieves the verified `DRAFTS` bucket attached by {@link requireDrafts}. */
export function getRequiredDrafts(c: AppContext): R2Bucket {
  const drafts = c.get("drafts");
  if (!drafts) {
    throw new ApiError(501, NOT_CONFIGURED_MESSAGE);
  }
  return drafts;
}
