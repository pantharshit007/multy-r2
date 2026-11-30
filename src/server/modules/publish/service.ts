import {
  CUSTOM_URLS_FLAG,
  DEFAULT_DRAFT_TITLE,
  EXTERNAL_ASSETS_DESCRIPTION,
  MAX_DESCRIPTION_LENGTH,
  MAX_PUBLISH_HTML_BYTES,
  MAX_PUBLISH_PAGES,
  PUBLISH_CACHE_CONTROL,
  PUBLISH_HTML_CONTENT_TYPE,
  SANDBOX_LIMITS,
} from "../../config/constants";
import { ApiError } from "../../core/errors";
import { sha256Hex } from "../../core/utils/crypto";
import { newDraftId, newInternalId } from "../../core/utils/ids";
import type {
  DraftMetadataInput,
  PublishCapabilities,
  ServiceResult,
  StoreVersionInput,
  DraftRow,
  NewPageInput,
  NewVersionInput,
  PublishPrincipal,
  PublishRequestContext,
  SlugStatus,
  UploadMetadata,
  UploadValidation,
} from "../../types";
import { validateUpload } from "./htmlPolicy";
import { cleanText, hasUploadContent, normalizeMetadata, requestPages } from "./input";
import {
  appendVersionStatements,
  createDraftStatements,
  findDraftBySlug,
  findOwnedDraft,
  findSlugOwner,
  findVersionById,
  updateDraftMetadata,
} from "./repository";
import { draftPublicUrl, draftRawUrl, draftVersionUrl, normalizeSlug, slugProblem } from "./urls";

/** What this principal may publish. Shared by uploads and `/api/check`. */
function capabilitiesFor(principal: PublishPrincipal): PublishCapabilities {
  return {
    flags: principal.flags,
    maxBytes: MAX_PUBLISH_HTML_BYTES,
    maxPages: MAX_PUBLISH_PAGES,
    customUrls: principal.flags.includes(CUSTOM_URLS_FLAG),
  };
}

function slugRequestProblem(slug: string, capabilities: PublishCapabilities): ApiError | null {
  if (!capabilities.customUrls) {
    return new ApiError(403, "Custom URLs are not enabled for this account. Upload without --slug.");
  }
  const problem = slugProblem(slug);
  return problem ? new ApiError(422, problem) : null;
}

function validationFailure(validation: UploadValidation): ServiceResult {
  return {
    status: 422,
    body: { ok: false, errors: validation.errors, warnings: validation.warnings, issues: validation.issues },
  };
}

function isSlugConflict(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed: drafts\.slug/i.test(error.message);
}

/** A read-only preflight: what the caller can publish, and whether a body would pass. Never writes. */
export async function checkUpload(ctx: PublishRequestContext, body: Record<string, unknown>): Promise<ServiceResult> {
  const capabilities = capabilitiesFor(ctx.principal);
  const report: Record<string, unknown> = {
    ok: true,
    account: { id: ctx.principal.accountId, name: ctx.principal.accountName, apiKeyName: ctx.principal.apiKeyName },
    flags: capabilities.flags,
    limits: { maxBytes: capabilities.maxBytes, maxPages: capabilities.maxPages },
    capabilities: {
      inlineScripts: true,
      multiPage: capabilities.maxPages > 1,
      customUrls: capabilities.customUrls,
      externalAssets: EXTERNAL_ASSETS_DESCRIPTION,
      blockedInSandbox: SANDBOX_LIMITS,
    },
  };

  if (hasUploadContent(body)) {
    const validation = await validateUpload(requestPages(body), capabilities);
    Object.assign(report, {
      ok: validation.ok,
      totalBytes: validation.totalBytes,
      pages: validation.pages.map((page) => ({
        path: page.path,
        bytes: page.bytes,
        title: page.title,
        hasScripts: page.hasScripts,
      })),
      issues: validation.issues,
      errors: validation.errors,
      warnings: validation.warnings,
    });
  }

  const slug = normalizeSlug(body.slug);
  if (slug !== null) {
    const slugReport = await slugStatus(ctx, slug, capabilities);
    report.slug = slugReport;
    if (slugReport.status === "unavailable" || slugReport.status === "taken") {
      report.ok = false;
    }
  }

  return { status: 200, body: report };
}

async function slugStatus(
  ctx: PublishRequestContext,
  slug: string,
  capabilities: PublishCapabilities,
): Promise<{ slug: string; status: SlugStatus; message?: string }> {
  const problem = slugRequestProblem(slug, capabilities);
  if (problem) return { slug, status: "unavailable", message: problem.message };

  const owner = await findSlugOwner(ctx.db, slug);
  if (!owner) return { slug, status: "available" };
  if (owner === ctx.principal.accountId) return { slug, status: "yours" };
  return { slug, status: "taken", message: `The custom URL "${slug}" belongs to another account.` };
}

/**
 * Publishes a new draft or a new version of an existing one. Identical content
 * keeps the current version (`unchanged: true`) without touching R2. New
 * content is written to immutable `DRAFTS` keys first, then recorded with one
 * atomic `db.batch()`; any batch failure deletes the just-written objects.
 */
export async function publishUpload(ctx: PublishRequestContext, body: Record<string, unknown>): Promise<ServiceResult> {
  const capabilities = capabilitiesFor(ctx.principal);
  const validation = await validateUpload(requestPages(body), capabilities);
  if (!validation.ok || !validation.contentHash) return validationFailure(validation);

  const slug = normalizeSlug(body.slug);
  if (slug !== null) {
    const problem = slugRequestProblem(slug, capabilities);
    if (problem) throw problem;
  }

  const requestedDraftId = cleanText(body.draftId);
  let existingDraft = await resolveTargetDraft(ctx, slug, requestedDraftId);
  const currentVersion = existingDraft?.current_version_id
    ? await findVersionById(ctx.db, existingDraft.current_version_id)
    : null;

  const filename = cleanText(body.filename);
  const metadata = normalizeMetadata(body.metadata);
  const draftMetadata: DraftMetadataInput = {
    title: validation.title || existingDraft?.title || filename || DEFAULT_DRAFT_TITLE,
    description: cleanText(body.description, MAX_DESCRIPTION_LENGTH),
    repoOrg: metadata.repoOrg,
    repoName: metadata.repoName,
    repoHost: metadata.repoHost,
    slug,
  };

  let created = false;
  let unchanged = false;
  let draftId: string;
  let versionId: string;
  let versionNumber: number;

  if (existingDraft && currentVersion && currentVersion.content_hash === validation.contentHash) {
    // A blind retry of identical content keeps the current version, unless a
    // concurrent delete or new version moved the draft since it was read.
    unchanged = await applyUnchangedMetadata(ctx, existingDraft.id, currentVersion.id, draftMetadata);
    if (!unchanged) {
      existingDraft = await findOwnedDraft(ctx.db, existingDraft.id, ctx.principal.accountId);
      if (!existingDraft) throw new ApiError(404, "Draft not found.");
    }
  }

  if (unchanged && existingDraft && currentVersion) {
    draftId = existingDraft.id;
    versionId = currentVersion.id;
    versionNumber = Number(currentVersion.version_number);
  } else {
    created = !existingDraft;
    draftId = existingDraft?.id ?? newDraftId();
    versionId = newInternalId();
    versionNumber = await storeNewVersion(ctx, {
      validation,
      existingDraft,
      draftId,
      versionId,
      filename,
      metadata,
      draftMetadata,
    });
  }

  const resolvedSlug = slug ?? existingDraft?.slug ?? null;
  const multiPage = validation.pages.length > 1;
  const publicUrl = draftPublicUrl(ctx.origin, resolvedSlug ?? draftId);

  return {
    status: created ? 201 : 200,
    body: {
      ok: true,
      created,
      unchanged,
      draftId,
      slug: resolvedSlug,
      versionId,
      versionNumber,
      title: draftMetadata.title,
      requestId: ctx.requestId,
      contentHash: validation.contentHash,
      totalBytes: validation.totalBytes,
      account: { id: ctx.principal.accountId, name: ctx.principal.accountName },
      publicUrl,
      rawUrl: draftRawUrl(ctx.origin, resolvedSlug ?? draftId),
      versionUrl: draftVersionUrl(ctx.origin, draftId, versionNumber, multiPage),
      ...(multiPage
        ? { pages: validation.pages.map((page) => ({ path: page.path, url: `${publicUrl}/${page.path}` })) }
        : {}),
      warnings: validation.warnings,
    },
  };
}

async function applyUnchangedMetadata(
  ctx: PublishRequestContext,
  draftId: string,
  expectedVersionId: string,
  draftMetadata: DraftMetadataInput,
): Promise<boolean> {
  try {
    return await updateDraftMetadata(ctx.db, draftId, ctx.principal.accountId, expectedVersionId, draftMetadata);
  } catch (error) {
    if (isSlugConflict(error)) throw new ApiError(409, "That custom URL was just taken. Pick another.");
    throw error;
  }
}

/**
 * A slug is the draft's portable identity: the same slug updates the same
 * draft. A draftId sent with it must name that same draft; with a free slug,
 * draftId names the draft to rename.
 */
async function resolveTargetDraft(
  ctx: PublishRequestContext,
  slug: string | null,
  requestedDraftId: string | null,
): Promise<DraftRow | null> {
  const slugDraft = slug ? await findDraftBySlug(ctx.db, slug) : null;
  if (slugDraft && slugDraft.account_id !== ctx.principal.accountId) {
    throw new ApiError(409, `The custom URL "${slug}" belongs to another account.`);
  }
  if (slugDraft && requestedDraftId && slugDraft.id !== requestedDraftId) {
    throw new ApiError(
      409,
      `The custom URL "${slug}" already names draft ${slugDraft.id}. Upload with --slug alone to update it.`,
    );
  }

  const existing =
    slugDraft ?? (requestedDraftId ? await findOwnedDraft(ctx.db, requestedDraftId, ctx.principal.accountId) : null);
  if (requestedDraftId && !existing) {
    throw new ApiError(404, "Draft not found.");
  }
  return existing;
}

async function storeNewVersion(ctx: PublishRequestContext, input: StoreVersionInput): Promise<number> {
  const { validation, draftId, versionId } = input;
  const indexPage = validation.pages.find((page) => page.path === "index.html")!;
  const extraPages = validation.pages.filter((page) => page !== indexPage);
  const indexKey = `drafts/${draftId}/versions/${versionId}.html`;

  const pages: NewPageInput[] = await Promise.all(
    extraPages.map(async (page) => ({
      path: page.path,
      objectKey: `drafts/${draftId}/versions/${versionId}/${page.path}`,
      contentHash: await sha256Hex(page.html),
      fileSize: page.bytes,
      title: page.title,
      hasInlineScript: page.hasScripts,
    })),
  );

  const writtenKeys = [indexKey, ...pages.map((page) => page.objectKey)];
  const htmlByKey = new Map<string, string>([
    [indexKey, indexPage.html],
    ...extraPages.map((page, index): [string, string] => [pages[index].objectKey, page.html]),
  ]);

  const statementsInput: NewVersionInput = {
    ...input.draftMetadata,
    draftId,
    accountId: ctx.principal.accountId,
    apiKeyId: ctx.principal.apiKeyId,
    versionId,
    eventId: newInternalId(),
    objectKey: indexKey,
    contentHash: validation.contentHash!,
    fileSize: validation.totalBytes,
    pageCount: validation.pages.length,
    hasInlineScript: indexPage.hasScripts,
    externalImageHosts: [...new Set(validation.pages.flatMap((page) => page.externalImageHosts))].sort(),
    sourceIp: ctx.sourceIp,
    userAgent: ctx.userAgent,
    cliVersion: input.metadata.cliVersion,
    gitBranch: input.metadata.gitBranch,
    gitCommitSha: input.metadata.gitCommitSha,
    gitCommitSubject: input.metadata.gitCommitSubject,
    gitDirty: input.metadata.gitDirty,
    originalFilename: input.filename,
    requestId: ctx.requestId,
    ciRunUrl: input.metadata.ciRunUrl,
    ciActor: input.metadata.ciActor,
    metadataJson: JSON.stringify(input.metadata),
    pages,
    now: new Date().toISOString(),
  };

  const cleanup = async () => {
    await ctx.drafts.delete(writtenKeys).catch((error) => {
      console.error("Could not remove unreferenced DRAFTS objects:", error);
    });
  };

  // Wait for every put to settle before cleaning up, so a slower put can never
  // recreate an object after cleanup ran.
  const puts = await Promise.allSettled(
    writtenKeys.map((key) =>
      ctx.drafts.put(key, htmlByKey.get(key)!, {
        httpMetadata: { contentType: PUBLISH_HTML_CONTENT_TYPE, cacheControl: PUBLISH_CACHE_CONTROL },
      }),
    ),
  );
  const failedPut = puts.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failedPut) {
    await cleanup();
    throw failedPut.reason;
  }

  try {
    if (!input.existingDraft) {
      await ctx.db.batch(createDraftStatements(ctx.db, statementsInput));
      return 1;
    }

    const results = await ctx.db.batch<{ version_seq: number }>(appendVersionStatements(ctx.db, statementsInput));
    const versionNumber = Number(results[0]?.results?.[0]?.version_seq ?? 0);
    if (!versionNumber) {
      await cleanup();
      throw new ApiError(404, "Draft not found.");
    }
    return versionNumber;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    await cleanup();
    if (isSlugConflict(error)) throw new ApiError(409, "That custom URL was just taken. Pick another.");
    throw error;
  }
}
