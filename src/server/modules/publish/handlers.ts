import {
  API_KEY_TOKEN_BYTES,
  API_KEY_TOKEN_PREFIX,
  CLI_AUTH_MESSAGE,
  DEFAULT_API_KEY_NAME,
  DEFAULT_DISABLE_REASON,
  MAX_CONTROL_BODY_BYTES,
  MAX_LONG_TEXT_LENGTH,
  MAX_PUBLISH_BODY_BYTES,
} from "../../config/constants";
import { ApiError } from "../../core/errors";
import { getRequiredDb } from "../../core/middleware/requireDb";
import { getRequiredDrafts } from "../../core/middleware/requireDrafts";
import { randomToken, sha256Hex } from "../../core/utils/crypto";
import { newInternalId } from "../../core/utils/ids";
import { readBoundedJsonObject } from "../../core/utils/validation";
import type { AppContext, PublishRequestContext } from "../../types";
import { getPublisher } from "./auth";
import { loadDraftSource, toDraftSummary, toVersionSummary } from "./drafts";
import { cleanText } from "./input";
import {
  disableDraft,
  findOwnedDraftByRef,
  insertApiKey,
  listAccountDrafts,
  listDraftVersions,
  revokeApiKey,
  setDraftFavorite,
  softDeleteDraft,
} from "./repository";
import { checkUpload, publishUpload } from "./service";
import { buildDraftPageResponse, resolveDraftView } from "./viewer";
import { draftPublicUrl, draftRawUrl } from "./urls";

const origin = (c: AppContext): string => new URL(c.req.url).origin;
const refParam = (c: AppContext): string => (c.req.param("ref") ?? "").toLowerCase();
const draftIdParam = (c: AppContext): string => c.req.param("ref") ?? "";

function publishContext(c: AppContext): PublishRequestContext {
  return {
    db: getRequiredDb(c),
    drafts: getRequiredDrafts(c),
    principal: getPublisher(c),
    origin: origin(c),
    requestId: c.req.header("cf-ray") ?? null,
    sourceIp: c.req.header("cf-connecting-ip") ?? null,
    userAgent: cleanText(c.req.header("user-agent"), MAX_LONG_TEXT_LENGTH),
  };
}

export function meHandler(c: AppContext): Response {
  const publisher = getPublisher(c);
  return c.json({
    accountId: publisher.accountId,
    accountName: publisher.accountName,
    apiKeyId: publisher.apiKeyId,
    apiKeyName: publisher.apiKeyName,
    flags: publisher.flags,
  });
}

export async function checkHandler(c: AppContext): Promise<Response> {
  const body = await readBoundedJsonObject(c, MAX_PUBLISH_BODY_BYTES, { allowEmpty: true });
  const result = await checkUpload(publishContext(c), body);
  return c.json(result.body, result.status);
}

export async function uploadHandler(c: AppContext): Promise<Response> {
  const body = await readBoundedJsonObject(c, MAX_PUBLISH_BODY_BYTES);
  const result = await publishUpload(publishContext(c), body);
  return c.json(result.body, result.status);
}

export async function listDraftsHandler(c: AppContext): Promise<Response> {
  const rows = await listAccountDrafts(getRequiredDb(c), getPublisher(c).accountId);
  return c.json({ ok: true, drafts: rows.map((row) => toDraftSummary(row, origin(c))) });
}

/** Multy extension: one owned draft with its version history. */
export async function getDraftHandler(c: AppContext): Promise<Response> {
  const db = getRequiredDb(c);
  const draft = await findOwnedDraftByRef(db, refParam(c), getPublisher(c).accountId);
  if (!draft) throw new ApiError(404, "Draft not found.");
  const versions = await listDraftVersions(db, draft.id);
  const ref = draft.slug ?? draft.id;
  return c.json({
    ok: true,
    draft: {
      draftId: draft.id,
      slug: draft.slug ?? null,
      title: draft.title,
      description: draft.description,
      disabled: Boolean(draft.disabled_at),
      disabledReason: draft.disabled_reason,
      favorite: Boolean(draft.favorited_at),
      createdAt: draft.created_at,
      updatedAt: draft.updated_at,
      publicUrl: draftPublicUrl(origin(c), ref),
      rawUrl: draftRawUrl(origin(c), ref),
    },
    versions: versions.map((version) => toVersionSummary(draft.id, version, origin(c))),
  });
}

export async function draftSourceHandler(c: AppContext): Promise<Response> {
  const accountId = c.get("publisher")?.accountId ?? null;
  return c.json(await loadDraftSource(getRequiredDb(c), getRequiredDrafts(c), refParam(c), accountId));
}

export async function favoriteDraftHandler(c: AppContext): Promise<Response> {
  const body = await readBoundedJsonObject(c, MAX_CONTROL_BODY_BYTES);
  if (typeof body.favorite !== "boolean") {
    throw new ApiError(400, "favorite must be true or false.");
  }
  const draftId = await setDraftFavorite(
    getRequiredDb(c),
    getPublisher(c).accountId,
    refParam(c),
    body.favorite ? new Date().toISOString() : null,
  );
  if (!draftId) throw new ApiError(404, "Draft not found on your account.");
  return c.json({ ok: true, draftId, favorite: body.favorite });
}

export async function disableDraftHandler(c: AppContext): Promise<Response> {
  const body = await readBoundedJsonObject(c, MAX_CONTROL_BODY_BYTES, { allowEmpty: true });
  const reason = cleanText(body.reason) ?? DEFAULT_DISABLE_REASON;
  const changed = await disableDraft(
    getRequiredDb(c),
    draftIdParam(c),
    getPublisher(c).accountId,
    reason,
    new Date().toISOString(),
  );
  if (!changed) throw new ApiError(404, "Draft not found.");
  return c.json({ ok: true });
}

export async function deleteDraftHandler(c: AppContext): Promise<Response> {
  const changed = await softDeleteDraft(
    getRequiredDb(c),
    draftIdParam(c),
    getPublisher(c).accountId,
    new Date().toISOString(),
  );
  if (!changed) throw new ApiError(404, "Draft not found.");
  return c.json({ ok: true });
}

export async function createApiKeyHandler(c: AppContext): Promise<Response> {
  const body = await readBoundedJsonObject(c, MAX_CONTROL_BODY_BYTES, { allowEmpty: true });
  const token = `${API_KEY_TOKEN_PREFIX}${randomToken(API_KEY_TOKEN_BYTES)}`;
  const id = newInternalId();
  const name = cleanText(body.name) ?? DEFAULT_API_KEY_NAME;
  await insertApiKey(getRequiredDb(c), {
    id,
    accountId: getPublisher(c).accountId,
    name,
    keyHash: await sha256Hex(token),
    now: new Date().toISOString(),
  });
  return c.json({ ok: true, apiKey: { id, name }, token }, 201);
}

export async function revokeApiKeyHandler(c: AppContext): Promise<Response> {
  const revoked = await revokeApiKey(
    getRequiredDb(c),
    c.req.param("apiKeyId") ?? "",
    getPublisher(c).accountId,
    new Date().toISOString(),
  );
  if (!revoked) throw new ApiError(404, "API key not found.");
  return c.json({ ok: true });
}

export function cliAuthHandler(c: AppContext): Response {
  return c.text(CLI_AUTH_MESSAGE);
}

export async function viewDraftHandler(c: AppContext): Promise<Response> {
  const url = new URL(c.req.url);
  const view = await resolveDraftView(getRequiredDb(c), url.pathname, url.search);
  if (view.kind === "redirect") return c.redirect(view.location, 302);
  return buildDraftPageResponse(getRequiredDrafts(c), view);
}
