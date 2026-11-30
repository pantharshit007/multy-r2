/** Account + API key behind an authenticated publishing request. */
export interface PublishPrincipal {
  accountId: string;
  accountName: string;
  apiKeyId: string;
  apiKeyName: string;
  flags: string[];
  /** True when authenticated with `AUTH_KEY_SECRET` (may manage API keys). */
  isBootstrap: boolean;
}

export type ValidationIssueLevel = "error" | "warning";

/** Structured validation finding, matching the postplan@0.0.6 `issues[]` shape. */
export interface ValidationIssue {
  level: ValidationIssueLevel;
  code: string;
  message: string;
  fix?: string;
  line?: number;
  column?: number;
  count: number;
  path?: string;
}

export interface UploadPageInput {
  path: unknown;
  html: unknown;
}

export interface ValidatedPage {
  path: string;
  html: string;
  bytes: number;
  title: string | null;
  hasScripts: boolean;
  externalImageHosts: string[];
}

export interface UploadValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  issues: ValidationIssue[];
  pages: ValidatedPage[];
  totalBytes: number;
  title: string | null;
  contentHash: string | null;
}

export interface UploadLimits {
  maxBytes: number;
  maxPages: number;
}

/** Client-supplied provenance; stored for audit only, never trusted for authorization. */
export interface UploadMetadata {
  repoOrg: string | null;
  repoName: string | null;
  repoHost: string | null;
  cliVersion: string | null;
  gitBranch: string | null;
  gitCommitSha: string | null;
  gitCommitSubject: string | null;
  gitDirty: boolean | null;
  ciRunUrl: string | null;
  ciActor: string | null;
  ciProvider: string | null;
  fileSha256: string | null;
}

export interface DraftRow {
  id: string;
  account_id: string;
  slug: string | null;
  title: string;
  description: string | null;
  current_version_id: string | null;
  version_seq: number;
  repo_org: string | null;
  repo_name: string | null;
  repo_host: string | null;
  favorited_at: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  disabled_at: string | null;
  disabled_reason: string | null;
}

export interface DraftVersionRow {
  id: string;
  draft_id: string;
  version_number: number;
  object_key: string;
  content_hash: string;
  file_size: number;
  page_count: number;
  has_inline_script: number;
  created_at: string;
}

export interface DraftPageRow {
  draft_version_id: string;
  path: string;
  object_key: string;
  content_hash: string;
  file_size: number;
  title: string | null;
  has_inline_script: number;
}

export type SlugStatus = "available" | "yours" | "taken" | "unavailable";

export interface PrincipalRow {
  api_key_id: string;
  api_key_name: string;
  account_id: string;
  account_name: string;
  flags_json: string;
}

export interface DraftVersionSummary {
  version_number: number;
  page_count: number;
  file_size: number;
  created_at: string;
  git_branch: string | null;
  git_commit_sha: string | null;
  git_commit_subject: string | null;
  git_dirty: number | null;
}

export interface AccountDraftRow extends DraftRow {
  latest_version_number: number | null;
  latest_version_at: string | null;
  version_count: number;
}

export interface DraftMetadataInput {
  title: string;
  description: string | null;
  repoOrg: string | null;
  repoName: string | null;
  repoHost: string | null;
  slug: string | null;
}

export interface NewVersionInput extends DraftMetadataInput {
  draftId: string;
  accountId: string;
  apiKeyId: string;
  versionId: string;
  eventId: string;
  objectKey: string;
  contentHash: string;
  fileSize: number;
  pageCount: number;
  hasInlineScript: boolean;
  externalImageHosts: string[];
  sourceIp: string | null;
  userAgent: string | null;
  cliVersion: string | null;
  gitBranch: string | null;
  gitCommitSha: string | null;
  gitCommitSubject: string | null;
  gitDirty: boolean | null;
  originalFilename: string | null;
  requestId: string | null;
  ciRunUrl: string | null;
  ciActor: string | null;
  metadataJson: string;
  pages: NewPageInput[];
  now: string;
}

export interface NewPageInput {
  path: string;
  objectKey: string;
  contentHash: string;
  fileSize: number;
  title: string | null;
  hasInlineScript: boolean;
}

/** Per-request dependencies for publishing services. */
export interface PublishRequestContext {
  db: D1Database;
  drafts: R2Bucket;
  principal: PublishPrincipal;
  origin: string;
  requestId: string | null;
  sourceIp: string | null;
  userAgent: string | null;
}

/** What a principal may publish; shared by uploads and `/api/check`. */
export interface PublishCapabilities {
  flags: string[];
  maxBytes: number;
  maxPages: number;
  customUrls: boolean;
}

export interface ServiceResult {
  status: 200 | 201 | 422;
  body: Record<string, unknown>;
}

export interface StoreVersionInput {
  validation: UploadValidation;
  existingDraft: DraftRow | null;
  draftId: string;
  versionId: string;
  filename: string | null;
  metadata: UploadMetadata;
  draftMetadata: DraftMetadataInput;
}

export interface DraftTarget {
  ref: string;
  /** Decoded path segments below the draft root: `/d/<ref>` → `[]`, `/d/<ref>/` → `[""]`. */
  segments: string[];
}

export interface DraftPage {
  kind: "page";
  draft: DraftRow;
  version: DraftVersionRow;
  objectKey: string;
  hasInlineScript: boolean;
}

export type DraftViewResult = { kind: "redirect"; location: string } | DraftPage;

export interface SourceLocation {
  startLine: number;
  startCol: number;
  attrs?: Record<string, { startLine: number; startCol: number }>;
}

/** Minimal structural view of a parse5 node used by the HTML policy. */
export interface PolicyNode {
  nodeName: string;
  tagName?: string;
  value?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: PolicyNode[];
  sourceCodeLocation?: SourceLocation | null;
}

export interface IssueOptions {
  node?: PolicyNode;
  attr?: string;
  fix?: string;
}

export interface HtmlValidation {
  issues: ValidationIssue[];
  title: string | null;
  hasScripts: boolean;
  externalImageHosts: string[];
}
