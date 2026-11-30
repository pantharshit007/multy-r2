import { Hono } from "hono";
import { HEALTH_CHECK_MESSAGE, HEALTHZ_PATH } from "../../config/constants";
import type { AppEnv } from "../../types";

/**
 * Health & liveness routes mounted at root (`/` and `/healthz`).
 *
 *   GET /                    plain-text liveness message
 *   GET /healthz             JSON liveness (`{ ok, db }`; pass `?probe=true` to run `SELECT 1` on D1,
 *                            returning `503 { ok: false, db, error }` when the probe fails)
 */
export const healthRoutes = new Hono<AppEnv>({ strict: false });

healthRoutes.get("/", (c) => c.text(HEALTH_CHECK_MESSAGE));

healthRoutes.get(HEALTHZ_PATH, async (c) => {
  const hasDb = Boolean(c.env.DB);
  if (hasDb && c.req.query("probe") === "true") {
    try {
      await c.env.DB!.prepare("SELECT 1").first();
    } catch (error) {
      console.error(error);
      return c.json({ ok: false, db: hasDb, error: "D1 probe failed" }, 503);
    }
  }
  return c.json({ ok: true, db: hasDb });
});
