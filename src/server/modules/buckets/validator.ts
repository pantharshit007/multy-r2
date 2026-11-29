import type { AccessMode, BucketInput, BucketPatchInput } from "../../../shared";
import { ACCESS_MODES, DEFAULT_BUCKET_ACCESS_MODE, DEFAULT_BUCKET_SORT_ORDER } from "../../config/constants";
import { ApiError } from "../../core/errors";
import { trimToNull } from "../../core/utils/validation";
import { assertValidUserBindingName } from "../../services/r2Bindings";

const ACCESS_MODE_SET = new Set<AccessMode>(ACCESS_MODES);

export function parseBucketInput(input: Record<string, unknown>): Required<BucketInput> {
  const name = trimToNull(input.name);
  if (!name) {
    throw new ApiError(400, "Bucket name is required");
  }

  return {
    name,
    bindingName: normalizeOptionalBindingName(input.bindingName),
    endpoint: normalizeUrl(input.endpoint),
    customDomain: normalizeUrl(input.customDomain),
    accessMode: normalizeAccessMode(input.accessMode ?? DEFAULT_BUCKET_ACCESS_MODE),
    sortOrder: normalizeSortOrder(input.sortOrder),
  };
}

export function parseBucketPatchInput(input: Record<string, unknown>): BucketPatchInput {
  const patch: BucketPatchInput = {};

  if ("name" in input) {
    const name = trimToNull(input.name);
    if (!name) {
      throw new ApiError(400, "Bucket name is required");
    }
    patch.name = name;
  }

  if ("bindingName" in input) patch.bindingName = normalizeOptionalBindingName(input.bindingName);
  if ("endpoint" in input) patch.endpoint = normalizeUrl(input.endpoint);
  if ("customDomain" in input) patch.customDomain = normalizeUrl(input.customDomain);
  if ("accessMode" in input) patch.accessMode = normalizeAccessMode(input.accessMode);
  if ("sortOrder" in input) patch.sortOrder = normalizeSortOrder(input.sortOrder);

  return patch;
}

export function normalizeUrl(value: unknown): string | null {
  const raw = trimToNull(value);
  if (!raw) return null;
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

  try {
    const url = new URL(withProtocol);
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    throw new ApiError(400, "URL fields must be valid URLs or domains");
  }
}

function normalizeOptionalBindingName(value: unknown): string | null {
  const binding = trimToNull(value);
  if (!binding) return null;
  return assertValidUserBindingName(binding);
}

function normalizeAccessMode(value: unknown): AccessMode {
  if (typeof value !== "string" || !ACCESS_MODE_SET.has(value as AccessMode)) {
    throw new ApiError(400, "Access mode must be public, private, or signed-link");
  }
  return value as AccessMode;
}

function normalizeSortOrder(value: unknown): number {
  if (value === undefined || value === null || value === "") return DEFAULT_BUCKET_SORT_ORDER;
  const number = Number(value);
  if (!Number.isInteger(number)) {
    throw new ApiError(400, "Sort order must be an integer");
  }
  return number;
}
