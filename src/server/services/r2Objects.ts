import { FOLDER_CONTENT_TYPE } from "../../shared/constants";
import { guessContentType } from "../../shared/utils/contentType";
import { isDirectoryContentType } from "../../shared/utils/objectKeys";
import { ApiError } from "../core/errors";
import type { ListedR2ObjectsResult, ListR2ObjectsOptions } from "../types";

export interface PutR2ObjectOptions {
  contentType?: string;
  customMetadata?: Record<string, string>;
  /** When true, only writes if the key does not already exist (atomic skip). */
  ifNoneMatch?: boolean;
}

export async function listR2Objects(
  bucket: R2Bucket,
  options: ListR2ObjectsOptions,
): Promise<ListedR2ObjectsResult> {
  const listed = await bucket.list({
    prefix: options.prefix || undefined,
    delimiter: options.delimiter || undefined,
    cursor: options.cursor || undefined,
    limit: options.limit,
    include: ["httpMetadata"],
  });

  return {
    objects: listed.objects.map((object) => {
      const contentType = object.httpMetadata?.contentType ?? null;
      return {
        key: object.key,
        size: object.size,
        uploaded: object.uploaded?.toISOString() ?? null,
        etag: object.etag,
        httpEtag: object.httpEtag,
        contentType,
        isFolder: object.key.endsWith("/") || isDirectoryContentType(contentType),
      };
    }),
    truncated: listed.truncated,
    cursor: listed.truncated ? listed.cursor : null,
    delimitedPrefixes: listed.delimitedPrefixes ?? [],
  };
}

export async function headR2Object(bucket: R2Bucket, key: string): Promise<R2Object> {
  const object = await bucket.head(key);
  if (!object) {
    throw new ApiError(404, "Object not found");
  }
  return object;
}

export async function getR2Object(bucket: R2Bucket, key: string): Promise<R2ObjectBody> {
  const object = await bucket.get(key);
  if (!object) {
    throw new ApiError(404, "Object not found");
  }
  return object;
}

export async function putR2Object(
  bucket: R2Bucket,
  rawKey: string,
  body: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
  options?: PutR2ObjectOptions,
): Promise<{ key: string; object: R2Object }> {
  const contentType = options?.contentType || guessContentType(rawKey);
  const isFolder = contentType.split(";")[0].trim().toLowerCase() === FOLDER_CONTENT_TYPE;
  const key = isFolder && !rawKey.endsWith("/") ? `${rawKey}/` : rawKey;

  const written = await bucket.put(key, body, {
    httpMetadata: { contentType },
    customMetadata: options?.customMetadata,
    onlyIf: options?.ifNoneMatch ? { etagDoesNotMatch: "*" } : undefined,
  });

  if (!written) {
    throw new ApiError(412, "Object already exists");
  }

  return { key, object: written };
}

export async function deleteR2Object(bucket: R2Bucket, key: string): Promise<void> {
  await bucket.delete(key);
}
