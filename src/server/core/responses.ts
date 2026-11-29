import { guessContentType } from "../../shared/utils/contentType";

export interface ObjectResponseOptions {
  cacheControl?: string;
}

/** Builds a standardized HTTP 200 HEAD response for an R2 object. */
export function buildObjectHeadResponse(object: R2Object, options?: ObjectResponseOptions): Response {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("content-length", String(object.size));
  headers.set("x-content-type-options", "nosniff");
  if (options?.cacheControl) {
    headers.set("cache-control", options.cacheControl);
  }
  return new Response(null, { status: 200, headers });
}

/** Builds a standardized HTTP 200 GET response for an R2 object body. */
export function buildObjectGetResponse(
  object: R2ObjectBody,
  key: string,
  options?: ObjectResponseOptions,
): Response {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has("content-type")) {
    headers.set("content-type", guessContentType(key));
  }
  headers.set("etag", object.httpEtag);
  headers.set("content-length", String(object.size));
  headers.set("x-content-type-options", "nosniff");
  if (options?.cacheControl) {
    headers.set("cache-control", options.cacheControl);
  }
  return new Response(object.body, { status: 200, headers });
}
