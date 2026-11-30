import { ApiError } from "../../core/errors";
import { buildObjectGetResponse, buildObjectHeadResponse } from "../../core/responses";
import { resolveObjectKeyFromRequest } from "../../core/utils/objectKey";
import { getDefaultR2Bucket, isReservedBindingName, tryGetUserR2Bucket } from "../../services/r2Bindings";
import { getR2Object, headR2Object } from "../../services/r2Objects";
import type { AppContext } from "../../types";

/**
 * Resolves `/cdn/:bindingName/:key` or `/cdn/:key`:
 *  - If the first segment matches a configured R2 binding, serves from that
 *    binding.
 *  - If it names a reserved binding (e.g. `DRAFTS`), returns 404 so the whole
 *    prefix is blocked instead of silently reading the default bucket.
 *  - Otherwise safely falls back to the default bucket (even for segments like
 *    `2026` or `v1.0` that are not valid binding identifiers).
 */
function resolvePublicAlias(c: AppContext): { bucket: R2Bucket; key: string } {
  const bindingSegment = c.req.param("bindingName") ?? null;
  const routeKey = c.req.param("key") ?? "";

  if (bindingSegment && isReservedBindingName(bindingSegment)) {
    throw new ApiError(404, "Object not found");
  }

  const explicitBucket = tryGetUserR2Bucket(c.env, bindingSegment);
  if (explicitBucket) {
    return {
      bucket: explicitBucket,
      key: resolveObjectKeyFromRequest(c, routeKey),
    };
  }

  const fullKey = bindingSegment ? `${bindingSegment}/${routeKey}` : routeKey;
  return {
    bucket: getDefaultR2Bucket(c.env),
    key: resolveObjectKeyFromRequest(c, fullKey),
  };
}

/**
 * Hono dispatches `HEAD` through matching `GET` routes; branching here ensures
 * `HEAD /cdn/...` calls `bucket.head()` without opening an R2 body stream.
 */
export async function getOrHeadCdnObjectHandler(c: AppContext): Promise<Response> {
  const { bucket, key } = resolvePublicAlias(c);
  if (c.req.method === "HEAD") {
    const object = await headR2Object(bucket, key);
    return buildObjectHeadResponse(object);
  }

  const object = await getR2Object(bucket, key);
  return buildObjectGetResponse(object, key);
}
