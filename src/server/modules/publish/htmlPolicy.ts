import { parse } from "parse5";
import {
  MAX_HTML_MARKUP_TOKENS,
  MAX_HTML_NESTING_DEPTH,
  MAX_PAGE_PATH_LENGTH,
  MAX_PAGE_PATH_SEGMENTS,
  MAX_TITLE_LENGTH,
  PAGE_SEGMENT_PATTERN,
  RESERVED_PAGE_ROOTS,
} from "../../config/constants";
import { sha256Hex } from "../../core/utils/crypto";
import type {
  HtmlValidation,
  IssueOptions,
  PolicyNode,
  UploadLimits,
  UploadPageInput,
  UploadValidation,
  ValidatedPage,
  ValidationIssue,
  ValidationIssueLevel,
} from "../../types";

/*
 * Workers-native port of postplan@0.0.6 `src/html-policy.js`. The rules and the
 * `issues[]` / `errors[]` / `warnings[]` shapes match upstream so a page that
 * passes `postplan check` against postplan.dev passes here too. Byte counting
 * uses TextEncoder and hashing uses Web Crypto instead of Node Buffer/crypto.
 */

const textEncoder = new TextEncoder();

const EMBED_FIX = "Link to the page instead of embedding it.";
const BLOCKED_TAGS = new Map<string, string>([
  ["form", "Forms cannot submit on Postplan. Use inputs without a <form> wrapper."],
  ["iframe", EMBED_FIX],
  ["object", EMBED_FIX],
  ["embed", EMBED_FIX],
  ["applet", EMBED_FIX],
]);

const URL_ATTRS = new Set(["href", "src", "action", "formaction", "poster", "srcdoc", "xlink:href"]);
const BLOCKED_PROTOCOLS = ["javascript:", "vbscript:", "file:"];

// Scripts the browser runs. Inline only: the CSP never allows a script URL.
const EXECUTABLE_SCRIPT_TYPES = new Set(["", "text/javascript", "application/javascript", "module"]);
// Inert data blocks. The browser never runs these.
const DATA_SCRIPT_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "text/plain",
  "text/template",
  "text/html",
  "text/markdown",
  "text/csv",
]);

// Every token of a <link rel> must be one of these. The serving CSP bounds what
// they can load (https stylesheets, fonts, and icons).
const ALLOWED_LINK_RELS = new Set([
  "stylesheet",
  "alternate",
  "icon",
  "shortcut",
  "apple-touch-icon",
  "preconnect",
  "dns-prefetch",
]);

// Event handler content attributes browsers run. A handler missing here still
// cannot run: a draft with no detected scripts is served with script-src-attr 'none'.
const EVENT_HANDLER_ATTRS = new Set(
  `abort afterprint animationcancel animationend animationiteration animationstart
  auxclick beforecopy beforecut beforeinput beforematch beforepaste beforeprint
  beforetoggle beforeunload beforexrselect begin blur cancel canplay
  canplaythrough change click close command contentvisibilityautostatechange
  contextlost contextmenu contextrestored copy cuechange cut dblclick devicemotion
  deviceorientation deviceorientationabsolute drag dragend dragenter dragexit
  dragleave dragover dragstart drop durationchange emptied encrypted end ended
  error focus focusin focusout formdata freeze fullscreenchange fullscreenerror
  gesturechange gestureend gesturestart gotpointercapture hashchange input
  invalid keydown keypress keyup languagechange load loadeddata loadedmetadata
  loadstart lostpointercapture message messageerror mousedown mouseenter
  mouseleave mousemove mouseout mouseover mouseup mousewheel offline online
  orientationchange pagehide pagereveal pageshow pageswap paste pause play
  playing pointercancel pointerdown pointerenter pointerleave pointermove
  pointerout pointerover pointerrawupdate pointerup popstate prerenderingchange
  progress ratechange readystatechange rejectionhandled repeat reset resize
  resume scroll scrollend scrollsnapchange scrollsnapchanging search
  securitypolicyviolation seeked seeking select selectionchange selectstart
  slotchange stalled storage submit suspend timeupdate toggle touchcancel
  touchend touchmove touchstart transitioncancel transitionend transitionrun
  transitionstart unhandledrejection unload visibilitychange volumechange waiting
  waitingforkey webkitanimationend webkitanimationiteration webkitanimationstart
  webkitfullscreenchange webkitfullscreenerror webkittransitionend wheel zoom`
    .split(/\s+/)
    .map((event) => `on${event}`),
);

// Tags whose src must already be hosted somewhere: publishing only hosts HTML.
const EMBED_SRC_TAGS = new Set(["img", "video", "audio", "source", "track"]);

// Browser APIs that fail inside the scripted-draft sandbox (opaque origin,
// connect-src 'none', no allow-modals). Reported as warnings.
const SANDBOX_APIS = [
  {
    code: "sandbox-storage",
    pattern: /\b(localStorage|sessionStorage|indexedDB)\b/,
    message: "Scripts use browser storage, which throws in the Postplan sandbox.",
    fix: "Keep state in memory or in location.hash.",
  },
  {
    code: "sandbox-cookie",
    pattern: /\bdocument\.cookie\b/,
    message: "Scripts use document.cookie, which throws in the Postplan sandbox.",
    fix: "Keep state in memory or in location.hash.",
  },
  {
    code: "sandbox-network",
    pattern: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/,
    message: "Scripts make network requests, which the Postplan sandbox blocks.",
    fix: 'Inline the data in the page, for example in a <script type="application/json"> block.',
  },
  {
    code: "sandbox-dialog",
    pattern: /\b(alert|confirm|prompt)\s*\(/,
    message: "Scripts use alert/confirm/prompt, which do nothing in the Postplan sandbox.",
    fix: "Show messages in the page instead.",
  },
  {
    code: "sandbox-worker",
    pattern: /\bnew\s+(Shared)?Worker\b/,
    message: "Scripts start workers, which the Postplan sandbox blocks.",
    fix: "Run the code on the main thread.",
  },
];

/** Collects issues, merging repeats into one entry with a count and the first location. */
function createIssueList() {
  const byKey = new Map<string, ValidationIssue>();
  function add(level: ValidationIssueLevel, code: string, message: string, options: IssueOptions = {}) {
    const key = `${level}\0${code}\0${message}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
      return;
    }
    const location = options.node?.sourceCodeLocation;
    const start = (options.attr && location?.attrs?.[options.attr]) || location;
    byKey.set(key, {
      level,
      code,
      message,
      ...(options.fix ? { fix: options.fix } : {}),
      ...(start ? { line: start.startLine, column: start.startCol } : {}),
      count: 1,
    });
  }
  return {
    error: (code: string, message: string, options?: IssueOptions) => add("error", code, message, options),
    warning: (code: string, message: string, options?: IssueOptions) => add("warning", code, message, options),
    list: () => [...byKey.values()],
  };
}

/** Validates one HTML document's markup (size limits are enforced by {@link validateUpload}). */
function validateHtml(html: string): HtmlValidation {
  const issues = createIssueList();

  if (html.trim() === "") {
    issues.error("empty", "HTML document is empty.");
    return { issues: issues.list(), title: null, hasScripts: false, externalImageHosts: [] };
  }

  let document: PolicyNode;
  try {
    // scriptingEnabled: false so <noscript> children parse as real elements:
    // a reader without JavaScript sees them, so the policy must see them too.
    document = parse(html, { scriptingEnabled: false, sourceCodeLocationInfo: true }) as unknown as PolicyNode;
  } catch {
    issues.error("parse-failed", "HTML document could not be parsed.");
    return { issues: issues.list(), title: null, hasScripts: false, externalImageHosts: [] };
  }

  let title: string | null = null;
  let hasScripts = false;
  const externalImageHosts = new Set<string>();
  const scriptSources: Array<{ node: PolicyNode; attr?: string; text: string }> = [];

  function visit(node: PolicyNode): void {
    if (!node.tagName) return;
    const tagName = node.tagName.toLowerCase();
    const attributes = new Map(
      (node.attrs ?? []).map((attr) => [attr.name.toLowerCase(), String(attr.value ?? "").trim()]),
    );

    const blockedFix = BLOCKED_TAGS.get(tagName);
    if (blockedFix) {
      issues.error("blocked-tag", `Blocked <${tagName}> tag.`, { node, fix: blockedFix });
    }

    if (tagName === "script") {
      if (attributes.has("src")) {
        issues.error("external-script", "External script sources are not allowed.", {
          node,
          fix: "Inline the code in a <script> block.",
        });
      }

      const scriptType = (attributes.get("type") ?? "").toLowerCase();
      if (EXECUTABLE_SCRIPT_TYPES.has(scriptType)) {
        hasScripts = true;
        scriptSources.push({ node, text: collectText(node) });
      } else if (!DATA_SCRIPT_TYPES.has(scriptType)) {
        issues.error("script-type", `Unsupported script type "${scriptType}".`, {
          node,
          fix: 'Use a classic or type="module" inline script, or type="application/json" for data.',
        });
      }
    }

    if (tagName === "link") {
      const rels = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const blockedRel = rels.find((rel) => !ALLOWED_LINK_RELS.has(rel));
      if (!rels.length || blockedRel) {
        issues.error("link-rel", `<link rel="${blockedRel ?? ""}"> is not allowed.`, {
          node,
          fix: "Only stylesheet, icon, and preconnect links are allowed.",
        });
      } else if (!/^https:\/\//i.test(attributes.get("href") ?? "")) {
        issues.error("link-href", "Linked stylesheets and icons must use https URLs.", {
          node,
          fix: "Inline the CSS in a <style> block, or host the file and use its https URL.",
        });
      }
    }

    if (EMBED_SRC_TAGS.has(tagName)) {
      // srcset candidates are "url descriptor" pairs separated by ", ". Data
      // URLs contain a comma with no space after it, so they stay whole.
      const references: Array<[string, string | undefined]> = [
        ["src", attributes.get("src")],
        ["poster", attributes.get("poster")],
        ...(attributes.get("srcset") ?? "")
          .split(/,\s+/)
          .map((candidate): [string, string | undefined] => ["srcset", candidate.trim().split(/\s+/)[0]]),
      ];
      for (const [name, value] of references) {
        if (value && isLocalReference(value)) {
          issues.warning("relative-asset", `"${value}" will not load. Postplan only hosts HTML pages.`, {
            node,
            attr: name,
            fix: "Upload the file (for example to a Multy R2 bucket) and use its https URL, or inline it as a data: URL.",
          });
        }
      }
    }

    for (const attr of node.attrs ?? []) {
      const name = attr.name.toLowerCase();
      const value = String(attr.value ?? "").trim();

      // Inline handlers run under the same sandbox as inline scripts.
      if (EVENT_HANDLER_ATTRS.has(name)) {
        hasScripts = true;
        scriptSources.push({ node, attr: attr.name, text: value });
      }

      if (name === "srcdoc") {
        issues.error("srcdoc", 'Blocked "srcdoc" attribute.', { node, attr: attr.name, fix: EMBED_FIX });
      }

      if (URL_ATTRS.has(name)) {
        const normalized = value.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
        if (BLOCKED_PROTOCOLS.some((protocol) => normalized.startsWith(protocol))) {
          issues.error("unsafe-url", `Blocked unsafe URL in "${name}" attribute.`, {
            node,
            attr: attr.name,
            fix: "Use an https link, or an event listener added from a <script> block.",
          });
        }
      }

      if (name === "style" && /expression\s*\(|behavior\s*:|url\s*\(\s*javascript:/i.test(value)) {
        issues.error("unsafe-css", "Blocked unsafe inline CSS.", { node, attr: attr.name });
      }
    }

    if (tagName === "meta" && (attributes.get("http-equiv") ?? "").toLowerCase() === "refresh") {
      issues.error("meta-refresh", "Blocked meta refresh tag.", { node, fix: "Use a normal link." });
    }

    if (tagName === "img") {
      const host = externalHost(attributes.get("src"));
      if (host) externalImageHosts.add(host);
    }

    if (tagName === "title" && !title) {
      title = collectText(node).trim().slice(0, MAX_TITLE_LENGTH) || null;
    }
  }

  let tooDeep = false;
  const stack: Array<{ node: PolicyNode; depth: number }> = [{ node: document, depth: 0 }];
  while (stack.length) {
    const { node, depth } = stack.pop()!;
    visit(node);
    const children = node.childNodes ?? [];
    if (depth >= MAX_HTML_NESTING_DEPTH) {
      // Only a child beyond the limit makes the document too deep.
      if (children.length) tooDeep = true;
      continue;
    }
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: children[index], depth: depth + 1 });
    }
  }
  if (tooDeep) {
    issues.error("too-deep", `HTML is nested more than ${MAX_HTML_NESTING_DEPTH} levels deep.`);
  }

  for (const api of SANDBOX_APIS) {
    const source = scriptSources.find(({ text }) => api.pattern.test(text));
    if (source) {
      issues.warning(api.code, api.message, { node: source.node, attr: source.attr, fix: api.fix });
    }
  }

  if (!title) {
    issues.warning("no-title", "No <title> found; Postplan will use a generic title.");
  }

  return {
    issues: issues.list(),
    title,
    hasScripts,
    externalImageHosts: [...externalImageHosts].sort(),
  };
}

/**
 * Validates a whole upload: one page, or a folder of pages that link to each
 * other by relative path. `/api/check` and `/api/uploads` share this so a
 * passing check always means a passing upload.
 */
export async function validateUpload(
  pages: UploadPageInput[] | null,
  limits: UploadLimits,
): Promise<UploadValidation> {
  const issues: ValidationIssue[] = [];

  if (!Array.isArray(pages) || pages.length === 0) {
    issues.push(uploadIssue("empty", "Upload has no HTML pages."));
    return uploadResult(issues, [], 0);
  }

  const multiPage = pages.length > 1;
  if (pages.length > limits.maxPages) {
    issues.push(uploadIssue("too-many-pages", `Upload has ${pages.length} pages; the limit is ${limits.maxPages}.`));
  }

  // Measure everything before parsing so oversized uploads never build an AST.
  const candidates: Array<{ path: string; html: string; bytes: number }> = [];
  const seen = new Set<string>();
  for (const page of pages) {
    const path = page?.path;
    const pathProblem = pagePathProblem(path);
    if (pathProblem) {
      issues.push(uploadIssue("page-path", pathProblem));
      continue;
    }
    const pagePath = path as string;
    if (seen.has(pagePath)) {
      issues.push(uploadIssue("page-path", `Page path "${pagePath}" appears twice.`));
      continue;
    }
    seen.add(pagePath);
    const html = typeof page.html === "string" ? page.html : "";
    candidates.push({ path: pagePath, html, bytes: textEncoder.encode(html).byteLength });
  }

  if (!seen.has("index.html")) {
    issues.push(uploadIssue("missing-index", "Uploads need an index.html page."));
  }

  const totalBytes = candidates.reduce((sum, page) => sum + page.bytes, 0);
  if (totalBytes > limits.maxBytes) {
    issues.push(
      uploadIssue("too-large", sizeMessage(totalBytes, limits.maxBytes), {
        fix: "Split the report into linked pages or trim inline assets. Do not drop requested content.",
      }),
    );
    return uploadResult(issues, [], totalBytes);
  }

  // Parser memory grows with tags and attributes, not bytes, so bound them
  // before building any AST (keeps the 128 MiB Worker isolate safe).
  const markupTokens = candidates.reduce((sum, page) => sum + countMarkupTokens(page.html), 0);
  if (markupTokens > MAX_HTML_MARKUP_TOKENS) {
    issues.push(
      uploadIssue(
        "too-complex",
        `HTML has about ${markupTokens} tags and attributes; the limit is ${MAX_HTML_MARKUP_TOKENS}.`,
        { fix: "Simplify the markup or move large tables and lists into inline data rendered by a script." },
      ),
    );
    return uploadResult(issues, [], totalBytes);
  }

  const results: ValidatedPage[] = [];
  for (const candidate of candidates) {
    const validation = validateHtml(candidate.html);
    results.push({
      path: candidate.path,
      html: candidate.html,
      bytes: candidate.bytes,
      title: validation.title,
      hasScripts: validation.hasScripts,
      externalImageHosts: validation.externalImageHosts,
    });
    issues.push(...validation.issues.map((issue) => (multiPage ? { path: candidate.path, ...issue } : issue)));
  }

  return uploadResult(issues, results, totalBytes);
}

/** The single-line form of an issue, used for the `errors`/`warnings` string arrays. */
export function formatIssue(issue: ValidationIssue): string {
  const location = issue.line ? `line ${issue.line}:${issue.column}` : null;
  const where = [issue.path, location].filter(Boolean).join(" ");
  const count = issue.count > 1 ? ` (${issue.count} places)` : "";
  const fix = issue.fix ? ` Fix: ${issue.fix}` : "";
  return `${where ? `${where}: ` : ""}${issue.message}${count}${fix}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${+(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${+(bytes / 1024).toFixed(1)} KiB`;
  return `${bytes} bytes`;
}

function pagePathProblem(path: unknown): string | null {
  if (typeof path !== "string" || !path) return "Page path is missing.";
  const segments = path.split("/");
  if (path.length > MAX_PAGE_PATH_LENGTH || segments.length > MAX_PAGE_PATH_SEGMENTS) {
    return `Page path "${path}" is too long.`;
  }
  if (!path.endsWith(".html") || !segments.every((segment) => PAGE_SEGMENT_PATTERN.test(segment))) {
    return `Page path "${path}" must be a relative .html path of letters, numbers, ".", "_", and "-".`;
  }
  const root = segments[0].replace(/\.html$/, "");
  if (RESERVED_PAGE_ROOTS.has(root.toLowerCase())) {
    return `Page path "${path}" uses the reserved name "${root}".`;
  }
  return null;
}

function sizeMessage(bytes: number, maxBytes: number): string {
  return `HTML is ${bytes} bytes (${formatBytes(bytes)}); the limit for this upload is ${maxBytes} bytes (${formatBytes(maxBytes)}).`;
}

function uploadIssue(code: string, message: string, options: { fix?: string } = {}): ValidationIssue {
  return { level: "error", code, message, ...(options.fix ? { fix: options.fix } : {}), count: 1 };
}

async function uploadResult(
  issues: ValidationIssue[],
  pages: ValidatedPage[],
  totalBytes: number,
): Promise<UploadValidation> {
  const index = pages.find((page) => page.path === "index.html") ?? pages[0];
  const ok = !issues.some((issue) => issue.level === "error");
  return {
    ok,
    errors: issues.filter((issue) => issue.level === "error").map(formatIssue),
    warnings: issues.filter((issue) => issue.level === "warning").map(formatIssue),
    issues,
    pages,
    totalBytes,
    title: index?.title ?? null,
    // Only valid uploads are stored, and invalid pages may have no HTML to hash.
    contentHash: ok ? await uploadContentHash(pages) : null,
  };
}

// One page hashes its bytes, so the value matches single-page versions. A
// folder hashes its sorted path/hash manifest.
async function uploadContentHash(pages: ValidatedPage[]): Promise<string> {
  if (pages.length === 1) return sha256Hex(pages[0].html);
  const entries = await Promise.all(pages.map(async (page) => `${page.path}\0${await sha256Hex(page.html)}`));
  return sha256Hex(entries.sort().join("\n"));
}

/**
 * Cheap upper bound on the nodes and attributes parse5 would allocate: every
 * `<` plus every whitespace-separated token inside a tag (quotes respected).
 * Over-counting (e.g. `<` in scripts) only makes the limit stricter.
 */
function countMarkupTokens(html: string): number {
  let tokens = 0;
  let inTag = false;
  let quote = "";
  let afterSpace = false;
  for (let index = 0; index < html.length; index += 1) {
    const char = html[index];
    if (!inTag) {
      if (char === "<") {
        tokens += 1;
        // Only `<x`, `</`, and `<!` open markup; a bare `<` in text stays text.
        inTag = /[A-Za-z/!]/.test(html[index + 1] ?? "");
        afterSpace = false;
      }
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === ">") {
      inTag = false;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === " " || char === "\n" || char === "\t" || char === "\r" || char === "\f") {
      afterSpace = true;
    } else if (afterSpace) {
      if (char !== "/" && char !== "=") tokens += 1;
      afterSpace = false;
    }
  }
  return tokens;
}

// True for paths that point at the author's machine or the draft's own host.
function isLocalReference(value: string): boolean {
  const raw = value.trim().toLowerCase();
  if (!raw || raw.startsWith("#")) return false;
  return !/^(https?:|data:|blob:|\/\/)/.test(raw);
}

// Lowercased host of an absolute http(s) (or protocol-relative) URL, or null.
function externalHost(value: string | undefined): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const candidate = raw.startsWith("//") ? `https:${raw}` : raw;
  try {
    const url = new URL(candidate);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return url.hostname.toLowerCase();
    }
  } catch {
    // relative path, data: URI, etc.
  }
  return null;
}

function collectText(node: PolicyNode): string {
  let value = "";
  for (const child of node.childNodes ?? []) {
    if (child.nodeName === "#text") value += child.value ?? "";
    value += collectText(child);
  }
  return value;
}
