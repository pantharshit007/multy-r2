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
