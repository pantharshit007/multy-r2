import { DRAFT_VIEWER_PREFIX, PUBLISH_CACHE_CONTROL, PUBLISH_HTML_CONTENT_TYPE } from "../../config/constants";
import { ApiError } from "../../core/errors";
import type { DraftPageRow, DraftRow, DraftVersionRow } from "../../types";
import { findPagesByPaths, findPublicDraft, findVersionById, findVersionByNumber } from "./repository";

const VERSION_NUMBER_PATTERN = /^[1-9]\d{0,8}$/;

interface DraftTarget {
  ref: string;
  /** Decoded path segments below the draft root: `/d/<ref>` → `[]`, `/d/<ref>/` → `[""]`. */
  segments: string[];
}

/**
 * Splits a `/d/<ref>/...` pathname into the draft ref and the segments below
 * it. Hono runs with `strict: false`, so the raw pathname (not route params) is
 * the only reliable source for trailing slashes, which multi-page drafts need.
 */
export function parseDraftTarget(pathname: string): DraftTarget | null {
  const segments: string[] = [];
  for (const raw of pathname.split("/").slice(1)) {
    let segment: string;
    try {
      segment = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (segment.includes("/")) return null;
    segments.push(segment);
  }
  if (`/${segments[0]}` !== DRAFT_VIEWER_PREFIX || !segments[1]) return null;
  return { ref: segments[1].toLowerCase(), segments: segments.slice(2) };
}

export type DraftViewResult =
  | { kind: "redirect"; location: string }
  | { kind: "page"; draft: DraftRow; version: DraftVersionRow; objectKey: string; hasInlineScript: boolean };

/**
 * Resolves what a draft URL serves. Below the draft root, `v/<n>/` pins a
 * version, `raw` (or `raw/`) names the index page, and anything else names a
 * page of a multi-page version. Mirrors postplan@0.0.6 `serveDraft`.
 */
export async function resolveDraftView(
  db: D1Database,
  pathname: string,
  search: string,
): Promise<DraftViewResult> {
  const target = parseDraftTarget(pathname);
  if (!target) throw notFound();

  let parts = target.segments;
  let versionNumber: number | undefined;
  if (parts[0] === "v") {
    if (!VERSION_NUMBER_PATTERN.test(parts[1] ?? "")) throw notFound();
    versionNumber = Number(parts[1]);
    parts = parts.slice(2);
  }
  const rawWithSlash = parts[0] === "raw" && parts.length === 2 && parts[1] === "";
  if (parts[0] === "raw" && (parts.length === 1 || rawWithSlash)) {
    parts = [""];
  }

  const draft = await findPublicDraft(db, target.ref);
  if (!draft) throw notFound();
  const version = versionNumber
    ? await findVersionByNumber(db, draft.id, versionNumber)
    : draft.current_version_id
      ? await findVersionById(db, draft.current_version_id)
      : null;
  if (!version) throw notFound();

  const multiPage = Number(version.page_count || 1) > 1;
  const pagePath = parts.join("/");

  // Relative links on ".../raw/" would resolve under "raw/"; ".../raw" resolves
  // them against the draft root, like the index page itself.
  if (rawWithSlash && multiPage) return redirect(pathname.slice(0, -1), search);

  if (pagePath === "" || pagePath === "index.html") {
    // Relative links between pages only resolve from a URL ending in "/".
    if (parts.length === 0 && multiPage) return redirect(`${pathname}/`, search);
    return { kind: "page", draft, version, objectKey: version.object_key, hasInlineScript: version.has_inline_script === 1 };
  }
  if (!multiPage) throw notFound();

  const candidates = pagePath.endsWith("/")
    ? [`${pagePath}index.html`]
    : pagePath.endsWith(".html")
      ? [pagePath]
      : [`${pagePath}.html`, `${pagePath}/index.html`];
  const rows = await findPagesByPaths(db, version.id, candidates);
  const page = candidates
    .map((path) => rows.find((row) => row.path === path))
    .find((row): row is DraftPageRow => Boolean(row));
  if (!page) throw notFound();
  if (page.path === `${pagePath}/index.html`) return redirect(`${pathname}/`, search);

  return { kind: "page", draft, version, objectKey: page.object_key, hasInlineScript: page.has_inline_script === 1 };
}

/** Streams a resolved draft page with the publishing CSP and no-store caching. */
export async function buildDraftPageResponse(
  drafts: R2Bucket,
  view: Extract<DraftViewResult, { kind: "page" }>,
): Promise<Response> {
  const object = await drafts.get(view.objectKey);
  if (!object) throw notFound();

  return new Response(object.body, {
    status: 200,
    headers: {
      "Content-Type": PUBLISH_HTML_CONTENT_TYPE,
      "Content-Security-Policy": draftContentSecurityPolicy(view.hasInlineScript),
      "Cache-Control": PUBLISH_CACHE_CONTROL,
      "X-Content-Type-Options": "nosniff",
      "X-Postplan-Draft-Id": view.draft.id,
      "X-Postplan-Draft-Version": String(Number(view.version.version_number)),
    },
  });
}

/**
 * Static drafts get `script-src 'none'`. Scripted drafts run inside a
 * response-level sandbox without `allow-same-origin`: scripts can update their
 * own DOM but get an opaque origin, so they cannot reach this Worker's
 * origin-scoped state or act as its APIs. Images, media, fonts, and stylesheets
 * may load from any https host (same policy as postplan@0.0.6).
 */
export function draftContentSecurityPolicy(allowInlineScripts: boolean): string {
  const inline = allowInlineScripts ? "'unsafe-inline'" : "'none'";
  const directives = [
    "default-src 'none'",
    `script-src ${inline}`,
    `script-src-attr ${inline}`,
    "style-src 'unsafe-inline' https:",
    "img-src https: data:",
    "media-src https: data:",
    "font-src https: data:",
    "connect-src 'none'",
    "worker-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri https:",
    "form-action 'none'",
  ];
  if (allowInlineScripts) {
    directives.push("sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox");
  }
  return directives.join("; ");
}

// Redirects within the draft, keeping the query. Targets always start with
// "/d/", so they can never become protocol-relative ("//host") URLs.
function redirect(path: string, search: string): DraftViewResult {
  return { kind: "redirect", location: `${path}${search}` };
}

function notFound(): ApiError {
  return new ApiError(404, "Draft not found");
}
