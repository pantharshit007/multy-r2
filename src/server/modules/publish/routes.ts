import { Hono } from "hono";
import { DRAFT_VIEWER_PREFIX } from "../../config/constants";
import { requireDb } from "../../core/middleware/requireDb";
import { requireDrafts } from "../../core/middleware/requireDrafts";
import type { AppEnv } from "../../types";
import { optionalPublisher, requireBootstrapPublisher, requirePublisher } from "./auth";
import {
  checkHandler,
  cliAuthHandler,
  createApiKeyHandler,
  deleteDraftHandler,
  disableDraftHandler,
  draftSourceHandler,
  favoriteDraftHandler,
  getDraftHandler,
  listDraftsHandler,
  meHandler,
  revokeApiKeyHandler,
  uploadHandler,
  viewDraftHandler,
} from "./handlers";

/**
 * postplan@0.0.6-compatible publishing API plus the sandboxed draft viewer.
 * Mounted at root with explicit full paths and per-route middleware (no
 * `use("*")`), so nothing here can intercept `/api/r2` or `/api/buckets`.
 *
 *   GET    /cli/auth                         plain-text key instructions (`postplan auth login`)
 *   GET    /api/me                           current account & key (auth)
 *   POST   /api/check                        validate without publishing (auth)
 *   POST   /api/uploads                      publish a draft or a new version (auth)
 *   GET    /api/drafts                       list drafts (auth)
 *   GET    /api/drafts/:ref                  one draft + version history (auth; Multy extension)
 *   GET    /api/drafts/:ref/source           current HTML for `postplan download` (optional auth)
 *   POST   /api/drafts/:ref/favorite         favorite / unfavorite (auth)
 *   POST   /api/drafts/:ref/disable          disable public serving (auth; draft ID)
 *   DELETE /api/drafts/:ref                  soft delete + free slug (auth; draft ID)
 *   POST   /api/api-keys                     mint a `pp_...` key (AUTH_KEY_SECRET only)
 *   POST   /api/api-keys/:apiKeyId/revoke    revoke a minted key (AUTH_KEY_SECRET only)
 *   GET    /d/:ref[/v/:n][/raw][/<page>]     public, CSP-sandboxed report viewer
 */
export const publishRoutes = new Hono<AppEnv>({ strict: false });

publishRoutes.get("/cli/auth", cliAuthHandler);

publishRoutes.get("/api/me", requirePublisher, meHandler);
publishRoutes.post("/api/check", requirePublisher, requireDrafts, checkHandler);
publishRoutes.post("/api/uploads", requirePublisher, requireDrafts, uploadHandler);

publishRoutes.get("/api/drafts", requirePublisher, listDraftsHandler);
publishRoutes.get("/api/drafts/:ref/source", optionalPublisher, requireDb, requireDrafts, draftSourceHandler);
publishRoutes.get("/api/drafts/:ref", requirePublisher, getDraftHandler);
publishRoutes.post("/api/drafts/:ref/favorite", requirePublisher, favoriteDraftHandler);
publishRoutes.post("/api/drafts/:ref/disable", requirePublisher, disableDraftHandler);
publishRoutes.delete("/api/drafts/:ref", requirePublisher, deleteDraftHandler);

publishRoutes.post("/api/api-keys", requirePublisher, requireBootstrapPublisher, createApiKeyHandler);
publishRoutes.post("/api/api-keys/:apiKeyId/revoke", requirePublisher, requireBootstrapPublisher, revokeApiKeyHandler);

publishRoutes.get(`${DRAFT_VIEWER_PREFIX}/*`, requireDb, requireDrafts, viewDraftHandler);
