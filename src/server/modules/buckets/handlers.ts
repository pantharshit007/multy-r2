import type { MessageResponse, ObjectListResponse, PrivateLinkResponse } from "../../../shared";
import { joinUrl } from "../../../shared";
import { DEFAULT_PRIVATE_LINK_TTL_SECONDS } from "../../../shared/constants";
import {
  DEFAULT_ADMIN_LIST_LIMIT,
  MAX_OBJECT_LIST_LIMIT,
  MAX_PRIVATE_LINK_TTL_SECONDS,
  MIN_OBJECT_LIST_LIMIT,
  MIN_PRIVATE_LINK_TTL_SECONDS,
  SIGNED_OBJECT_CACHE_CONTROL,
} from "../../config/constants";
import { ApiError } from "../../core/errors";
import { getRequiredDb } from "../../core/middleware/requireDb";
import { buildObjectGetResponse } from "../../core/responses";
import { sanitizeObjectKey } from "../../core/utils/objectKey";
import { clampNumber, isFile, readJsonObject, trimToNull } from "../../core/utils/validation";
import { getBoundR2Bucket } from "../../services/r2Bindings";
import { deleteR2Object, getR2Object, listR2Objects, putR2Object } from "../../services/r2Objects";
import { createPrivateObjectLink, verifyPrivateLink } from "../../services/signedLinks";
import type { AppContext } from "../../types";
import {
  createBucketRecord,
  deleteBucketRecord,
  getBucketRecord,
  listBucketRecords,
  updateBucketRecord,
} from "./repository";
import { parseBucketInput, parseBucketPatchInput } from "./validator";

const nowInSeconds = (): number => Math.floor(Date.now() / 1000);
const bucketIdParam = (c: AppContext): string => c.req.param("bucketId") ?? "";
const objectKeyParam = (c: AppContext): string => sanitizeObjectKey(c.req.param("key") ?? "");

export async function listBucketsHandler(c: AppContext): Promise<Response> {
  return c.json(await listBucketRecords(getRequiredDb(c)));
}

export async function createBucketHandler(c: AppContext): Promise<Response> {
  const input = parseBucketInput(await readJsonObject(c));
  const bucket = await createBucketRecord(getRequiredDb(c), input);
  return c.json(bucket, 201);
}

export async function updateBucketHandler(c: AppContext): Promise<Response> {
  const patch = parseBucketPatchInput(await readJsonObject(c));
  return c.json(await updateBucketRecord(getRequiredDb(c), bucketIdParam(c), patch));
}

export async function deleteBucketHandler(c: AppContext): Promise<Response> {
  await deleteBucketRecord(getRequiredDb(c), bucketIdParam(c));
  return c.json<MessageResponse>({ ok: true });
}

export async function listBucketObjectsHandler(c: AppContext): Promise<Response> {
  const bucket = await getBucketRecord(getRequiredDb(c), bucketIdParam(c));
  const r2 = getBoundR2Bucket(c.env, bucket);
  const limit = clampNumber(
    Number(c.req.query("limit") ?? DEFAULT_ADMIN_LIST_LIMIT),
    MIN_OBJECT_LIST_LIMIT,
    MAX_OBJECT_LIST_LIMIT,
  );

  const listed = await listR2Objects(r2, {
    prefix: c.req.query("prefix") ?? undefined,
    delimiter: c.req.query("delimiter") ?? undefined,
    cursor: c.req.query("cursor") ?? undefined,
    limit,
  });

  return c.json<ObjectListResponse>({
    objects: listed.objects.map((object) => ({
      key: object.key,
      size: object.size,
      uploaded: object.uploaded,
      etag: object.etag,
      publicUrl: bucket.publicBaseUrl ? joinUrl(bucket.publicBaseUrl, object.key) : null,
      contentType: object.contentType,
      isFolder: object.isFolder,
    })),
    truncated: listed.truncated,
    cursor: listed.cursor,
  });
}

export async function uploadBucketObjectHandler(c: AppContext): Promise<Response> {
  const bucket = await getBucketRecord(getRequiredDb(c), bucketIdParam(c));
  const r2 = getBoundR2Bucket(c.env, bucket);
  const form = await c.req.raw.formData();
  const file = form.get("file");

  if (!isFile(file)) {
    throw new ApiError(400, "Expected a multipart file field named 'file'");
  }

  const requestedKey = trimToNull(form.get("key"));
  const rawKey = sanitizeObjectKey(requestedKey ?? file.name);
  const { key } = await putR2Object(r2, rawKey, file.stream(), {
    contentType: file.type || undefined,
    customMetadata: { originalName: file.name },
  });

  return c.json(
    {
      key,
      publicUrl: bucket.publicBaseUrl ? joinUrl(bucket.publicBaseUrl, key) : null,
    },
    201,
  );
}

export async function deleteBucketObjectHandler(c: AppContext): Promise<Response> {
  const bucket = await getBucketRecord(getRequiredDb(c), bucketIdParam(c));
  const r2 = getBoundR2Bucket(c.env, bucket);
  await deleteR2Object(r2, objectKeyParam(c));
  return c.json<MessageResponse>({ ok: true });
}

export async function createPrivateLinkHandler(c: AppContext): Promise<Response> {
  const bucket = await getBucketRecord(getRequiredDb(c), bucketIdParam(c));
  getBoundR2Bucket(c.env, bucket);
  const key = objectKeyParam(c);
  const ttlSeconds = clampNumber(
    Number(c.req.query("expires") ?? DEFAULT_PRIVATE_LINK_TTL_SECONDS),
    MIN_PRIVATE_LINK_TTL_SECONDS,
    MAX_PRIVATE_LINK_TTL_SECONDS,
  );
  const expires = nowInSeconds() + ttlSeconds;
  const privateUrl = await createPrivateObjectLink(
    c.env,
    bucket.id,
    key,
    expires,
    new URL(c.req.url).origin,
  );

  return c.json<PrivateLinkResponse>({
    url: privateUrl,
    expiresAt: new Date(expires * 1000).toISOString(),
  });
}

export async function getSignedObjectHandler(c: AppContext): Promise<Response> {
  const bucket = await getBucketRecord(getRequiredDb(c), bucketIdParam(c));
  const r2 = getBoundR2Bucket(c.env, bucket);
  const key = objectKeyParam(c);
  const expires = Number(c.req.query("expires"));
  const signature = c.req.query("signature") ?? "";

  await verifyPrivateLink(c.env, bucket.id, key, expires, signature);

  const object = await getR2Object(r2, key);
  return buildObjectGetResponse(object, key, { cacheControl: SIGNED_OBJECT_CACHE_CONTROL });
}
