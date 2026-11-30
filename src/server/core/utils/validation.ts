import type { AppContext } from "../../types";
import { ApiError } from "../errors";

/** Parses a JSON object body, rejecting invalid JSON, arrays, and primitives with 400. */
export async function readJsonObject<T extends Record<string, unknown>>(c: AppContext): Promise<T> {
  let parsed: unknown;
  try {
    parsed = await c.req.json();
  } catch {
    throw new ApiError(400, "Expected a JSON request body");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError(400, "Expected a JSON object body");
  }

  return parsed as T;
}

/**
 * Reads a JSON object body capped at `maxBytes` (413 above it) without
 * buffering more than the cap. An empty body yields `{}` when `allowEmpty`.
 */
export async function readBoundedJsonObject<T extends Record<string, unknown>>(
  c: AppContext,
  maxBytes: number,
  options: { allowEmpty?: boolean } = {},
): Promise<T> {
  const declaredLength = Number(c.req.header("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new ApiError(413, "Request body is too large.");
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = c.req.raw.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ApiError(413, "Request body is too large.");
      }
      chunks.push(value);
    }
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  try {
    // Fatal decoding rejects malformed UTF-8 instead of silently storing U+FFFD.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new ApiError(400, "Request body must be valid UTF-8 JSON.");
  }
  if (!text.trim()) {
    if (options.allowEmpty) return {} as T;
    throw new ApiError(400, "Expected a JSON request body");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, "Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError(400, "Expected a JSON object body");
  }
  return parsed as T;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.floor(value), min), max);
}

export function isFile(value: unknown): value is File {
  return Boolean(value && typeof value === "object" && "name" in value && "stream" in value);
}

export function trimToNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
