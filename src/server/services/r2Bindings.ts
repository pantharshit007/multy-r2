import type { Bucket, EndpointBucketBinding } from "../../shared";
import { BINDING_NAME_REGEX } from "../../shared/constants";
import { DEFAULT_R2_BINDING_NAMES, R2_PROBE_LIMIT, RESERVED_R2_BINDINGS } from "../config/constants";
import { ApiError } from "../core/errors";
import type { Env } from "../env";
import { BUCKET_NAMES } from "../generated/bucketNames";

/** True for bindings reserved for internal use (e.g. `DRAFTS`), which user routes must never reach. */
export function isReservedBindingName(value: string): boolean {
  return RESERVED_R2_BINDINGS.includes(value.trim());
}

/** Validates a user-supplied R2 binding variable name and rejects reserved bindings. */
export function assertValidUserBindingName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || !BINDING_NAME_REGEX.test(trimmed)) {
    throw new ApiError(
      400,
      "Binding name must start with a letter or underscore and contain only letters, digits, underscores, or hyphens",
    );
  }
  if (isReservedBindingName(trimmed)) {
    throw new ApiError(400, `R2 binding '${trimmed}' is reserved and cannot be used here`);
  }
  return trimmed;
}

export function getBoundR2Bucket(env: Env, bucket: Bucket): R2Bucket {
  if (!bucket.bindingName) {
    throw new ApiError(400, "This bucket needs a Worker R2 binding for file operations");
  }

  const bindingName = assertValidUserBindingName(bucket.bindingName);
  const binding = env[bindingName];
  if (!isR2Bucket(binding)) {
    throw new ApiError(400, `R2 binding '${bindingName}' is not configured on this Worker`);
  }

  return binding;
}

/**
 * Resolves the default R2 bucket for unscoped `/api/r2` and `/cdn` routes:
 *  1. Explicit `env.DEFAULT_BUCKET_BINDING` — fails fast with 500 if set but invalid/unbound.
 *  2. Standard default names (`R2_BUCKET`, then `BUCKET_A`).
 *
 * Never falls back arbitrarily across other bindings so adding or renaming a
 * bucket can never silently expose or retarget unscoped requests.
 */
export function getDefaultR2Bucket(env: Env): R2Bucket {
  if (env.DEFAULT_BUCKET_BINDING !== undefined) {
    const explicitDefault = env.DEFAULT_BUCKET_BINDING.trim();
    if (!explicitDefault || !BINDING_NAME_REGEX.test(explicitDefault)) {
      throw new ApiError(500, "DEFAULT_BUCKET_BINDING is not a valid R2 binding name");
    }
    if (isReservedBindingName(explicitDefault)) {
      throw new ApiError(500, `DEFAULT_BUCKET_BINDING cannot use the reserved binding '${explicitDefault}'`);
    }
    const candidate = env[explicitDefault];
    if (!isR2Bucket(candidate)) {
      throw new ApiError(500, `DEFAULT_BUCKET_BINDING '${explicitDefault}' is not configured on this Worker`);
    }
    return candidate;
  }

  for (const name of DEFAULT_R2_BINDING_NAMES) {
    const candidate = env[name];
    if (isR2Bucket(candidate)) return candidate;
  }

  throw new ApiError(
    500,
    `Configure an R2 binding named ${DEFAULT_R2_BINDING_NAMES[0]} or ${DEFAULT_R2_BINDING_NAMES[1]}, or set DEFAULT_BUCKET_BINDING`,
  );
}

/**
 * Resolves an explicit R2 binding when `bindingName` is provided (`string`),
 * or falls back to the default bucket only when unscoped (`undefined`).
 * A blank string (e.g. `/api/r2/bucket/%20`) is rejected with 400.
 */
export function getSelectedR2Bucket(env: Env, bindingName: string | undefined): R2Bucket {
  if (bindingName === undefined) {
    return getDefaultR2Bucket(env);
  }

  const normalized = assertValidUserBindingName(bindingName);
  const bucket = env[normalized];
  if (!isR2Bucket(bucket)) {
    throw new ApiError(400, `R2 binding '${normalized}' is not configured on this Worker`);
  }

  return bucket;
}

/**
 * Non-throwing lookup for `/cdn/:segment/:key`. Returns `null` when the segment
 * is not a valid R2 binding (e.g. numeric folder names like `2026` or dotted
 * segments like `v1.0`), allowing `/cdn` to fall back safely to the default
 * bucket instead of throwing 400. Reserved bindings also return `null`; callers
 * decide how to block them (see `modules/cdn/handlers.ts`).
 */
export function tryGetUserR2Bucket(env: Env, candidate: string | null): R2Bucket | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (!trimmed || !BINDING_NAME_REGEX.test(trimmed) || isReservedBindingName(trimmed)) {
    return null;
  }

  const bucket = env[trimmed];
  return isR2Bucket(bucket) ? bucket : null;
}

export async function listUserR2Bindings(
  env: Env,
  options?: { probe?: boolean },
): Promise<EndpointBucketBinding[]> {
  const shouldProbe = options?.probe ?? false;
  const entries = Object.entries(env).filter(
    ([bindingName, value]) => isR2Bucket(value) && !isReservedBindingName(bindingName),
  );

  const bindings = await Promise.all(
    entries.map(async ([bindingName, value]) => {
      const bucket = value as R2Bucket;
      if (shouldProbe) {
        try {
          await bucket.list({ limit: R2_PROBE_LIMIT });
        } catch {
          return null;
        }
      }

      return {
        id: bindingName,
        name: BUCKET_NAMES[bindingName] ?? bindingName,
        bindingName,
      } satisfies EndpointBucketBinding;
    }),
  );

  return bindings
    .filter((binding): binding is EndpointBucketBinding => binding !== null)
    .sort(
      (left, right) =>
        bucketBindingSortRank(env, left.bindingName) - bucketBindingSortRank(env, right.bindingName) ||
        left.bindingName.localeCompare(right.bindingName),
    );
}

export function isR2Bucket(value: unknown): value is R2Bucket {
  return Boolean(
    value &&
      typeof value === "object" &&
      "head" in value &&
      "list" in value &&
      "put" in value &&
      "get" in value &&
      "delete" in value &&
      typeof value.head === "function" &&
      typeof value.list === "function" &&
      typeof value.put === "function" &&
      typeof value.get === "function" &&
      typeof value.delete === "function",
  );
}

function bucketBindingSortRank(env: Env, bindingName: string): number {
  const explicitDefault = env.DEFAULT_BUCKET_BINDING?.trim();
  if (explicitDefault && bindingName === explicitDefault) return 0;
  if (bindingName === DEFAULT_R2_BINDING_NAMES[0]) return 1;
  if (bindingName === DEFAULT_R2_BINDING_NAMES[1]) return 2;
  return 3;
}
