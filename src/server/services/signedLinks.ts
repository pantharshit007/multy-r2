import { BUCKETS_API_PREFIX } from "../config/constants";
import { ApiError } from "../core/errors";
import { constantTimeEqual, hmacSha256Base64Url } from "../core/utils/crypto";
import { encodeKey } from "../core/utils/objectKey";
import type { Env } from "../env";

export async function createPrivateObjectLink(
  env: Env,
  bucketId: string,
  key: string,
  expires: number,
  origin: string,
): Promise<string> {
  const signature = await signPrivateLink(env, bucketId, key, expires);
  const privateUrl = new URL(
    `${BUCKETS_API_PREFIX}/${encodeURIComponent(bucketId)}/signed/${encodeKey(key)}`,
    origin,
  );
  privateUrl.searchParams.set("expires", String(expires));
  privateUrl.searchParams.set("signature", signature);
  return privateUrl.toString();
}

export async function signPrivateLink(
  env: Env,
  bucketId: string,
  key: string,
  expires: number,
): Promise<string> {
  if (!env.PRIVATE_LINK_SECRET || env.PRIVATE_LINK_SECRET.startsWith("replace-with")) {
    throw new ApiError(500, "PRIVATE_LINK_SECRET must be configured before generating private links");
  }

  return hmacSha256Base64Url(env.PRIVATE_LINK_SECRET, `${bucketId}:${key}:${expires}`);
}

export async function verifyPrivateLink(
  env: Env,
  bucketId: string,
  key: string,
  expires: number,
  signature: string,
): Promise<void> {
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(expires) || expires < nowSeconds) {
    throw new ApiError(401, "Private link has expired");
  }

  const expected = await signPrivateLink(env, bucketId, key, expires);
  if (!constantTimeEqual(signature, expected)) {
    throw new ApiError(401, "Invalid private link signature");
  }
}
