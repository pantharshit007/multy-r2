import {
  DEFAULT_R2_LIST_LIMIT,
  HEALTH_CHECK_MESSAGE,
  MAX_OBJECT_LIST_LIMIT,
  MIN_OBJECT_LIST_LIMIT,
} from "../../config/constants";
import { assertAuthorized } from "../../core/middleware/auth";
import { buildObjectGetResponse, buildObjectHeadResponse } from "../../core/responses";
import { resolveObjectKeyFromRequest } from "../../core/utils/objectKey";
import { clampNumber } from "../../core/utils/validation";
import { getSelectedR2Bucket, listUserR2Bindings } from "../../services/r2Bindings";
import {
  deleteR2Object,
  getR2Object,
  headR2Object,
  listR2Objects,
  putR2Object,
} from "../../services/r2Objects";
import type { AppContext } from "../../types";

function resolveBucket(c: AppContext): R2Bucket {
  return getSelectedR2Bucket(c.env, c.req.param("bindingName"));
}

function resolveKey(c: AppContext): string {
  return resolveObjectKeyFromRequest(c, c.req.param("key") ?? "");
}

export async function listBindingsHandler(c: AppContext): Promise<Response> {
  const probe = c.req.query("probe") === "true";
  return c.json(await listUserR2Bindings(c.env, { probe }));
}

export function healthCheckHandler(c: AppContext): Response {
  const bindingName = c.req.param("bindingName");
  if (bindingName !== undefined) {
    getSelectedR2Bucket(c.env, bindingName);
  }
  return c.text(HEALTH_CHECK_MESSAGE);
}

export async function listObjectsHandler(c: AppContext): Promise<Response> {
  const bucket = resolveBucket(c);
  const limitParam = c.req.query("limit");
  const limit = limitParam
    ? clampNumber(Number(limitParam), MIN_OBJECT_LIST_LIMIT, MAX_OBJECT_LIST_LIMIT)
    : DEFAULT_R2_LIST_LIMIT;

  const listed = await listR2Objects(bucket, {
    prefix: c.req.query("prefix") ?? undefined,
    delimiter: c.req.query("delimiter") ?? undefined,
    cursor: c.req.query("cursor") ?? undefined,
    limit,
  });

  return c.json({
    objects: listed.objects,
    truncated: listed.truncated,
    cursor: listed.truncated ? listed.cursor : undefined,
    ...(listed.delimitedPrefixes.length > 0 ? { delimitedPrefixes: listed.delimitedPrefixes } : {}),
  });
}

/**
 * Hono dispatches `HEAD` through matching `GET` routes before discarding the
 * body, so branching on `c.req.method` here ensures `HEAD /api/r2/:key`
 * enforces auth and calls `bucket.head()` instead of `bucket.get()`.
 */
export async function getOrHeadObjectHandler(c: AppContext): Promise<Response> {
  if (c.req.method === "HEAD") {
    assertAuthorized(c);
    const object = await headR2Object(resolveBucket(c), resolveKey(c));
    return buildObjectHeadResponse(object);
  }

  const key = resolveKey(c);
  const object = await getR2Object(resolveBucket(c), key);
  return buildObjectGetResponse(object, key);
}

export async function putObjectHandler(c: AppContext): Promise<Response> {
  const bucket = resolveBucket(c);
  const rawKey = resolveKey(c);
  const ifNoneMatch = c.req.header("if-none-match")?.trim() === "*";

  const { key, object } = await putR2Object(bucket, rawKey, c.req.raw.body, {
    contentType: c.req.header("content-type"),
    ifNoneMatch,
  });

  const accept = c.req.header("accept")?.toLowerCase() ?? "";
  if (accept.includes("application/json")) {
    return c.json(
      {
        key,
        size: object.size,
        etag: object.etag,
        httpEtag: object.httpEtag,
        uploaded: object.uploaded?.toISOString() ?? null,
        contentType: object.httpMetadata?.contentType ?? null,
      },
      200,
    );
  }

  return c.text("Done");
}

export async function deleteObjectHandler(c: AppContext): Promise<Response> {
  await deleteR2Object(resolveBucket(c), resolveKey(c));
  return c.body(null, 204);
}
