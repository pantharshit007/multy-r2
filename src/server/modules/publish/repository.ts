import { BOOTSTRAP_API_KEY_ID } from "../../config/constants";
import type {
  AccountDraftRow,
  DraftMetadataInput,
  DraftPageRow,
  DraftRow,
  DraftVersionRow,
  DraftVersionSummary,
  NewVersionInput,
  PrincipalRow,
  PublishPrincipal,
} from "../../types";

/*
 * Pure D1 SQL for the publishing module. D1 has no interactive transactions or
 * `SELECT ... FOR UPDATE`, so multi-row writes are returned as prepared
 * statements for the caller to run atomically with `db.batch()`.
 */

const PRINCIPAL_SELECT = `
  SELECT api_keys.id AS api_key_id, api_keys.name AS api_key_name,
         accounts.id AS account_id, accounts.name AS account_name, accounts.flags_json
  FROM api_keys
  JOIN accounts ON accounts.id = api_keys.account_id`;

export async function findPrincipalByKeyId(db: D1Database, apiKeyId: string): Promise<PublishPrincipal | null> {
  const row = await db
    .prepare(`${PRINCIPAL_SELECT} WHERE api_keys.id = ? AND api_keys.revoked_at IS NULL LIMIT 1`)
    .bind(apiKeyId)
    .first<PrincipalRow>();
  return row ? toPrincipal(row, apiKeyId === BOOTSTRAP_API_KEY_ID) : null;
}

/** Looks up a minted `pp_...` key by SHA-256 hash. The bootstrap row never matches. */
export async function findPrincipalByKeyHash(db: D1Database, keyHash: string): Promise<PublishPrincipal | null> {
  const row = await db
    .prepare(
      `${PRINCIPAL_SELECT} WHERE api_keys.key_hash = ? AND api_keys.id <> ? AND api_keys.revoked_at IS NULL LIMIT 1`,
    )
    .bind(keyHash, BOOTSTRAP_API_KEY_ID)
    .first<PrincipalRow>();
  return row ? toPrincipal(row, false) : null;
}

export async function touchApiKey(db: D1Database, apiKeyId: string, now: string): Promise<void> {
  await db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").bind(now, apiKeyId).run();
}

export async function insertApiKey(
  db: D1Database,
  input: { id: string; accountId: string; name: string; keyHash: string; now: string },
): Promise<void> {
  await db
    .prepare("INSERT INTO api_keys (id, account_id, name, key_hash, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(input.id, input.accountId, input.name, input.keyHash, input.now)
    .run();
}

/** Revokes a minted key. The bootstrap key is tied to `AUTH_KEY_SECRET` and cannot be revoked. */
export async function revokeApiKey(db: D1Database, apiKeyId: string, accountId: string, now: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE api_keys SET revoked_at = ?
       WHERE id = ? AND id <> ? AND account_id = ? AND revoked_at IS NULL`,
    )
    .bind(now, apiKeyId, BOOTSTRAP_API_KEY_ID, accountId)
    .run();
  return result.meta.changes > 0;
}

export async function findDraftBySlug(db: D1Database, slug: string): Promise<DraftRow | null> {
  return db
    .prepare("SELECT * FROM drafts WHERE slug = ? AND deleted_at IS NULL LIMIT 1")
    .bind(slug)
    .first<DraftRow>();
}

export async function findOwnedDraft(db: D1Database, draftId: string, accountId: string): Promise<DraftRow | null> {
  return db
    .prepare("SELECT * FROM drafts WHERE id = ? AND account_id = ? AND deleted_at IS NULL LIMIT 1")
    .bind(draftId, accountId)
    .first<DraftRow>();
}

/** `ref` is a draft ID or custom URL slug (lowercase); the formats never overlap. */
export async function findOwnedDraftByRef(db: D1Database, ref: string, accountId: string): Promise<DraftRow | null> {
  return db
    .prepare("SELECT * FROM drafts WHERE (id = ? OR slug = ?) AND account_id = ? AND deleted_at IS NULL LIMIT 1")
    .bind(ref, ref, accountId)
    .first<DraftRow>();
}

/** Active (not deleted, not disabled) draft by ID or slug, for public serving. */
export async function findPublicDraft(db: D1Database, ref: string): Promise<DraftRow | null> {
  return db
    .prepare(
      `SELECT * FROM drafts
       WHERE (id = ? OR slug = ?) AND deleted_at IS NULL AND disabled_at IS NULL
       LIMIT 1`,
    )
    .bind(ref, ref)
    .first<DraftRow>();
}

export async function findVersionById(db: D1Database, versionId: string): Promise<DraftVersionRow | null> {
  return db.prepare("SELECT * FROM draft_versions WHERE id = ? LIMIT 1").bind(versionId).first<DraftVersionRow>();
}

export async function findVersionByNumber(
  db: D1Database,
  draftId: string,
  versionNumber: number,
): Promise<DraftVersionRow | null> {
  return db
    .prepare("SELECT * FROM draft_versions WHERE draft_id = ? AND version_number = ? LIMIT 1")
    .bind(draftId, versionNumber)
    .first<DraftVersionRow>();
}

export async function listDraftVersions(db: D1Database, draftId: string): Promise<DraftVersionSummary[]> {
  const result = await db
    .prepare(
      `SELECT version_number, page_count, file_size, created_at, git_branch, git_commit_sha,
              git_commit_subject, git_dirty
       FROM draft_versions WHERE draft_id = ? ORDER BY version_number DESC`,
    )
    .bind(draftId)
    .all<DraftVersionSummary>();
  return result.results ?? [];
}

export async function findPagesByPaths(
  db: D1Database,
  versionId: string,
  paths: string[],
): Promise<DraftPageRow[]> {
  if (!paths.length) return [];
  const placeholders = paths.map(() => "?").join(", ");
  const result = await db
    .prepare(`SELECT * FROM draft_pages WHERE draft_version_id = ? AND path IN (${placeholders})`)
    .bind(versionId, ...paths)
    .all<DraftPageRow>();
  return result.results ?? [];
}

export async function listVersionPages(db: D1Database, versionId: string): Promise<DraftPageRow[]> {
  const result = await db
    .prepare("SELECT * FROM draft_pages WHERE draft_version_id = ? ORDER BY path")
    .bind(versionId)
    .all<DraftPageRow>();
  return result.results ?? [];
}

/** Every draft owned by an account: favorites first, then most recently updated. */
export async function listAccountDrafts(db: D1Database, accountId: string): Promise<AccountDraftRow[]> {
  const result = await db
    .prepare(
      `SELECT d.*, cv.version_number AS latest_version_number, cv.created_at AS latest_version_at,
              COALESCE(vc.version_count, 0) AS version_count
       FROM drafts d
       LEFT JOIN draft_versions cv ON cv.id = d.current_version_id
       LEFT JOIN (
         SELECT draft_id, COUNT(*) AS version_count FROM draft_versions GROUP BY draft_id
       ) vc ON vc.draft_id = d.id
       WHERE d.account_id = ? AND d.deleted_at IS NULL
       ORDER BY d.favorited_at IS NULL, d.updated_at DESC`,
    )
    .bind(accountId)
    .all<AccountDraftRow>();
  return result.results ?? [];
}

/** Favoriting is not an edit, so `updated_at` is untouched. Returns the draft ID or null. */
export async function setDraftFavorite(
  db: D1Database,
  accountId: string,
  ref: string,
  favoritedAt: string | null,
): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE drafts SET favorited_at = ?
       WHERE (id = ? OR slug = ?) AND account_id = ? AND deleted_at IS NULL
       RETURNING id`,
    )
    .bind(favoritedAt, ref, ref, accountId)
    .first<{ id: string }>();
  return row?.id ?? null;
}

export async function disableDraft(
  db: D1Database,
  draftId: string,
  accountId: string,
  reason: string,
  now: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE drafts SET disabled_at = ?, disabled_reason = ?, updated_at = ?
       WHERE id = ? AND account_id = ? AND deleted_at IS NULL`,
    )
    .bind(now, reason, now, draftId, accountId)
    .run();
  return result.meta.changes > 0;
}

/** Soft delete. Clearing the slug frees the custom URL for reuse. */
export async function softDeleteDraft(db: D1Database, draftId: string, accountId: string, now: string): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE drafts SET deleted_at = ?, slug = NULL, updated_at = ?
       WHERE id = ? AND account_id = ? AND deleted_at IS NULL`,
    )
    .bind(now, now, draftId, accountId)
    .run();
  return result.meta.changes > 0;
}

export async function findSlugOwner(db: D1Database, slug: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT account_id FROM drafts WHERE slug = ? AND deleted_at IS NULL LIMIT 1")
    .bind(slug)
    .first<{ account_id: string }>();
  return row?.account_id ?? null;
}

/**
 * Applies metadata for a re-upload of identical content; only new content moves
 * `updated_at`. Guarded by owner, liveness, and the expected current version so
 * a concurrent delete or new version is never overwritten. Returns false when
 * the guard did not match (caller re-reads the draft).
 */
export async function updateDraftMetadata(
  db: D1Database,
  draftId: string,
  accountId: string,
  expectedVersionId: string,
  input: DraftMetadataInput,
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE drafts
       SET title = ?, description = COALESCE(?, description), repo_org = COALESCE(?, repo_org),
           repo_name = COALESCE(?, repo_name), repo_host = COALESCE(?, repo_host), slug = COALESCE(?, slug)
       WHERE id = ? AND account_id = ? AND deleted_at IS NULL AND current_version_id = ?
       RETURNING id`,
    )
    .bind(
      input.title,
      input.description,
      input.repoOrg,
      input.repoName,
      input.repoHost,
      input.slug,
      draftId,
      accountId,
      expectedVersionId,
    )
    .first<{ id: string }>();
  return Boolean(row);
}

const VERSION_COLUMNS = `id, draft_id, version_number, object_key, content_hash, file_size, page_count,
  created_by_api_key_id, source_ip, user_agent, cli_version, git_branch, git_commit_sha,
  git_commit_subject, git_dirty, original_filename, request_id, has_inline_script,
  external_image_hosts, ci_run_url, ci_actor, created_at`;

function versionValues(input: NewVersionInput): unknown[] {
  return [
    input.objectKey,
    input.contentHash,
    input.fileSize,
    input.pageCount,
    input.apiKeyId,
    input.sourceIp,
    input.userAgent,
    input.cliVersion,
    input.gitBranch,
    input.gitCommitSha,
    input.gitCommitSubject,
    booleanInteger(input.gitDirty),
    input.originalFilename,
    input.requestId,
    input.hasInlineScript ? 1 : 0,
    JSON.stringify(input.externalImageHosts),
    input.ciRunUrl,
    input.ciActor,
    input.now,
  ];
}

// Inserted only when the version row exists, so an append that matched no
// live draft commits an empty batch (-> 404) instead of failing the page FK.
function pageStatements(db: D1Database, input: NewVersionInput): D1PreparedStatement[] {
  return input.pages.map((page) =>
    db
      .prepare(
        `INSERT INTO draft_pages (draft_version_id, path, object_key, content_hash, file_size, title, has_inline_script)
         SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM draft_versions WHERE id = ?)`,
      )
      .bind(
        input.versionId,
        page.path,
        page.objectKey,
        page.contentHash,
        page.fileSize,
        page.title,
        page.hasInlineScript ? 1 : 0,
        input.versionId,
      ),
  );
}

/** Statements creating a draft with version 1. Run with `db.batch()`. */
export function createDraftStatements(db: D1Database, input: NewVersionInput): D1PreparedStatement[] {
  return [
    db
      .prepare(
        `INSERT INTO drafts (id, account_id, slug, title, description, current_version_id, version_seq,
                             repo_org, repo_name, repo_host, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.draftId,
        input.accountId,
        input.slug,
        input.title,
        input.description,
        input.versionId,
        input.repoOrg,
        input.repoName,
        input.repoHost,
        input.now,
        input.now,
      ),
    db
      .prepare(`INSERT INTO draft_versions (${VERSION_COLUMNS}) VALUES (?, ?, 1, ${placeholders(19)})`)
      .bind(input.versionId, input.draftId, ...versionValues(input)),
    ...pageStatements(db, input),
    db
      .prepare(
        `INSERT INTO upload_events (id, draft_id, draft_version_id, api_key_id, event_type, source_ip, user_agent, metadata_json, created_at)
         VALUES (?, ?, ?, ?, 'draft.created', ?, ?, ?, ?)`,
      )
      .bind(input.eventId, input.draftId, input.versionId, input.apiKeyId, input.sourceIp, input.userAgent, input.metadataJson, input.now),
  ];
}

/**
 * Statements adding the next version to an existing draft. The version number
 * comes from an atomic `version_seq` increment, so concurrent uploads never
 * collide; the first statement's `RETURNING version_seq` yields it. When the
 * draft was deleted meanwhile, the update matches nothing and no version, page,
 * or event rows are inserted (callers treat that as 404).
 */
export function appendVersionStatements(db: D1Database, input: NewVersionInput): D1PreparedStatement[] {
  const draftScope = "FROM drafts d WHERE d.id = ? AND d.account_id = ? AND d.deleted_at IS NULL";
  return [
    db
      .prepare(
        `UPDATE drafts
         SET version_seq = version_seq + 1, current_version_id = ?, title = ?,
             description = COALESCE(?, description), repo_org = COALESCE(?, repo_org),
             repo_name = COALESCE(?, repo_name), repo_host = COALESCE(?, repo_host),
             slug = COALESCE(?, slug), updated_at = ?
         WHERE id = ? AND account_id = ? AND deleted_at IS NULL
         RETURNING version_seq`,
      )
      .bind(
        input.versionId,
        input.title,
        input.description,
        input.repoOrg,
        input.repoName,
        input.repoHost,
        input.slug,
        input.now,
        input.draftId,
        input.accountId,
      ),
    db
      .prepare(
        `INSERT INTO draft_versions (${VERSION_COLUMNS})
         SELECT ?, d.id, d.version_seq, ${placeholders(19)} ${draftScope}`,
      )
      .bind(input.versionId, ...versionValues(input), input.draftId, input.accountId),
    ...pageStatements(db, input),
    db
      .prepare(
        `INSERT INTO upload_events (id, draft_id, draft_version_id, api_key_id, event_type, source_ip, user_agent, metadata_json, created_at)
         SELECT ?, d.id, ?, ?, 'draft.updated', ?, ?, ?, ? ${draftScope}`,
      )
      .bind(
        input.eventId,
        input.versionId,
        input.apiKeyId,
        input.sourceIp,
        input.userAgent,
        input.metadataJson,
        input.now,
        input.draftId,
        input.accountId,
      ),
  ];
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function booleanInteger(value: boolean | null): number | null {
  return typeof value === "boolean" ? Number(value) : null;
}

function toPrincipal(row: PrincipalRow, isBootstrap: boolean): PublishPrincipal {
  return {
    accountId: row.account_id,
    accountName: row.account_name,
    apiKeyId: row.api_key_id,
    apiKeyName: row.api_key_name,
    flags: parseFlags(row.flags_json),
    isBootstrap,
  };
}

function parseFlags(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((flag): flag is string => typeof flag === "string") : [];
  } catch {
    return [];
  }
}
