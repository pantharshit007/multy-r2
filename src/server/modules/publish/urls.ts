import { DRAFT_VIEWER_PREFIX } from "../../config/constants";

const DRAFT_ID_PATTERN = /^[a-z0-9]{12}$/;
// Custom URLs ("slugs") are 3-40 characters of a-z, 0-9, and inner hyphens, and
// can never look like a generated draft ID (same rules as postplan@0.0.6).
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const RESERVED_SLUGS = new Set([
  "admin", "api", "app", "assets", "auth", "blog", "cdn", "cli", "d", "dashboard",
  "docs", "files", "help", "login", "mail", "postplan", "raw", "signin", "static",
  "status", "support", "www",
]);

/** Returns why a slug cannot be used, or null when the format is fine. */
export function slugProblem(slug: string): string | null {
  if (!SLUG_PATTERN.test(slug)) {
    return "Custom URLs are 3-40 characters of a-z, 0-9, and inner hyphens.";
  }
  if (slug.slice(2, 4) === "--") {
    return "Custom URLs cannot have hyphens as the third and fourth characters.";
  }
  if (DRAFT_ID_PATTERN.test(slug)) {
    return "Custom URLs cannot be 12 letters and numbers; that is the draft ID format.";
  }
  if (RESERVED_SLUGS.has(slug)) {
    return `"${slug}" is reserved.`;
  }
  return null;
}

/**
 * Returns null when no slug was sent. Any other value is lowercased; a blank
 * or non-string slug becomes "" so it is rejected by {@link slugProblem}.
 */
export function normalizeSlug(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** `ref` may be a draft ID or a custom URL slug; both name the same draft. */
export function draftPublicUrl(origin: string, ref: string): string {
  return `${origin}${DRAFT_VIEWER_PREFIX}/${ref}`;
}

export function draftRawUrl(origin: string, ref: string): string {
  return `${draftPublicUrl(origin, ref)}/raw`;
}

/** Version URLs use the draft ID, which never moves to another draft. */
export function draftVersionUrl(origin: string, draftId: string, versionNumber: number, multiPage: boolean): string {
  return `${draftPublicUrl(origin, draftId)}/v/${versionNumber}${multiPage ? "/" : ""}`;
}
