import { ApiError } from "../../core/errors";
import type { AccountDraftRow, DraftVersionSummary } from "../../types";
import { findPublicDraft, findVersionById, listVersionPages } from "./repository";
import { draftPublicUrl, draftRawUrl, draftVersionUrl } from "./urls";

/** The `GET /api/drafts` item shape read by `postplan list` (postplan@0.0.6). */
export function toDraftSummary(row: AccountDraftRow, origin: string) {
  const ref = row.slug ?? row.id;
  return {
    draftId: row.id,
    slug: row.slug ?? null,
    title: row.title,
    description: row.description,
    repoOrg: row.repo_org,
    repoName: row.repo_name,
    repoHost: row.repo_host,
    latestVersionNumber: row.latest_version_number === null ? null : Number(row.latest_version_number),
    versionCount: Number(row.version_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    latestVersionAt: row.latest_version_at,
    disabled: Boolean(row.disabled_at),
    favorite: Boolean(row.favorited_at),
    publicUrl: draftPublicUrl(origin, ref),
    rawUrl: draftRawUrl(origin, ref),
  };
}

export function toVersionSummary(draftId: string, row: DraftVersionSummary, origin: string) {
  const versionNumber = Number(row.version_number);
  return {
    versionNumber,
    pageCount: Number(row.page_count),
    fileSize: Number(row.file_size),
    createdAt: row.created_at,
    gitBranch: row.git_branch,
    gitCommitSha: row.git_commit_sha,
    gitCommitSubject: row.git_commit_subject,
    gitDirty: row.git_dirty === null ? null : Boolean(row.git_dirty),
    versionUrl: draftVersionUrl(origin, draftId, versionNumber, Number(row.page_count) > 1),
  };
}

/**
 * Every page of an active draft's current version, for `postplan download`.
 * Drafts are public, so no key is needed; `owned` tells the caller whether it
 * can upload edits back to the same draft.
 */
export async function loadDraftSource(db: D1Database, drafts: R2Bucket, ref: string, accountId: string | null) {
  const draft = await findPublicDraft(db, ref);
  const version = draft?.current_version_id ? await findVersionById(db, draft.current_version_id) : null;
  if (!draft || !version) throw new ApiError(404, "Draft not found.");

  const otherPages = Number(version.page_count || 1) > 1 ? await listVersionPages(db, version.id) : [];
  const pages = await Promise.all(
    [{ path: "index.html", object_key: version.object_key }, ...otherPages].map(async (page) => {
      const object = await drafts.get(page.object_key);
      if (!object) throw new ApiError(404, "Draft not found.");
      return { path: page.path, html: await object.text() };
    }),
  );

  return {
    ok: true,
    draftId: draft.id,
    slug: draft.slug ?? null,
    title: draft.title,
    versionNumber: Number(version.version_number),
    owned: draft.account_id === accountId,
    pages,
  };
}
