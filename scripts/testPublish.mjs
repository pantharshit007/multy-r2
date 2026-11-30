// Publishing (postplan@0.0.6-compatible) tests against real local D1 + R2
// bindings from `getPlatformProxy` (in-memory, nothing persisted).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { getPlatformProxy, unstable_splitSqlQuery as splitSqlQuery } from "wrangler";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "publish-test-secret";
const ORIGIN = "https://multy.example";

const proxy = await getPlatformProxy({ persist: false, envFiles: [] });
const server = await createServer({
  mode: "development",
  server: { middlewareMode: true },
  appType: "custom",
});

try {
  const migrationsDir = resolve(ROOT, "migrations");
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    for (const statement of splitSqlQuery(readFileSync(resolve(migrationsDir, file), "utf8"))) {
      await proxy.env.DB.prepare(statement).run();
    }
  }

  const { app } = await server.ssrLoadModule("/src/server/app.ts");
  const env = { ...proxy.env, AUTH_KEY_SECRET: SECRET };
  const owner = { Authorization: `Bearer ${SECRET}` };

  const request = (path, init = {}, bindings = env) => app.request(`${ORIGIN}${path}`, init, bindings);
  const postJson = (path, body, headers = owner, bindings = env) =>
    request(path, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }, bindings);
  const draftsObjectCount = async () => (await proxy.env.DRAFTS.list()).objects.length;

  const PAGE = "<!doctype html><html><head><title>First draft</title></head><body>exact bytes</body></html>";

  // 1. Reserved DRAFTS binding is unreachable through user routes.
  {
    const bindings = await request("/api/r2/bindings", { headers: owner });
    assert.equal(bindings.status, 200);
    assert.ok(!(await bindings.json()).some((binding) => binding.bindingName === "DRAFTS"));

    assert.equal((await request("/api/r2/bucket/DRAFTS")).status, 400);
    assert.equal((await request("/api/r2/bucket/DRAFTS/anything.html")).status, 400);
    assert.equal((await request("/cdn/DRAFTS/drafts/x.html")).status, 404);

    const register = await postJson("/api/buckets", { name: "Sneaky", bindingName: "DRAFTS" });
    assert.equal(register.status, 400, "D1 bucket registry must reject reserved bindings");

    const reservedDefault = await request("/cdn/file.txt", {}, { ...env, DEFAULT_BUCKET_BINDING: "DRAFTS" });
    assert.equal(reservedDefault.status, 500, "DEFAULT_BUCKET_BINDING must not select a reserved binding");
  }

  // 2. Auth: bootstrap, 401 without key, 501 guards after auth only.
  {
    const me = await request("/api/me", { headers: owner });
    assert.equal(me.status, 200);
    assert.deepEqual(await me.json(), {
      accountId: "acct_bootstrap",
      accountName: "Worker Owner",
      apiKeyId: "key_bootstrap",
      apiKeyName: "AUTH_KEY_SECRET",
      flags: ["custom-urls"],
    });

    assert.equal((await request("/api/me")).status, 401);
    assert.equal((await request("/api/me", { headers: { Authorization: "Bearer nope" } })).status, 401);
    assert.equal((await request("/api/me", { headers: { "x-api-key": SECRET } })).status, 200);

    const { DRAFTS: _drafts, ...noDrafts } = env;
    assert.equal((await postJson("/api/uploads", { html: PAGE }, {}, noDrafts)).status, 401);
    assert.equal((await postJson("/api/uploads", { html: PAGE }, owner, noDrafts)).status, 501);

    assert.equal((await request("/api/me", { headers: owner }, noDrafts)).status, 501, "Login must not succeed without DRAFTS");
    assert.equal((await request("/api/drafts", { headers: owner }, noDrafts)).status, 501);

    const { DB: _db, ...noDb } = env;
    assert.equal((await request("/api/me", {}, noDb)).status, 401);
    assert.equal((await request("/api/me", { headers: owner }, noDb)).status, 501);
  }

  // 3. Check + upload validation parity, exact bytes, CSP, dedupe, and versioning.
  let draftId;
  {
    const check = await postJson("/api/check", { html: "<!doctype html><iframe src='https://x'></iframe>" });
    assert.equal(check.status, 200);
    const checkBody = await check.json();
    assert.equal(checkBody.ok, false);
    assert.ok(checkBody.issues.some((issue) => issue.code === "blocked-tag"));

    const rejected = await postJson("/api/uploads", { html: "<script src='https://e.com/x.js'></script>" });
    assert.equal(rejected.status, 422);
    assert.ok((await rejected.json()).errors.some((error) => error.includes("External script")));

    const tooLarge = await postJson("/api/check", { html: "a".repeat(2 * 1024 * 1024 + 1) });
    assert.ok((await tooLarge.json()).issues.some((issue) => issue.code === "too-large"));

    const created = await postJson("/api/uploads", { html: PAGE, filename: "first.html" });
    assert.equal(created.status, 201);
    const receipt = await created.json();
    draftId = receipt.draftId;
    assert.match(draftId, /^[a-z0-9]{12}$/);
    assert.equal(receipt.created, true);
    assert.equal(receipt.versionNumber, 1);
    assert.equal(receipt.publicUrl, `${ORIGIN}/d/${draftId}`);
    assert.equal(receipt.rawUrl, `${ORIGIN}/d/${draftId}/raw`);
    assert.equal(receipt.versionUrl, `${ORIGIN}/d/${draftId}/v/1`);
    assert.equal(receipt.title, "First draft");

    const served = await request(`/d/${draftId}/raw`);
    assert.equal(served.status, 200);
    assert.equal(await served.text(), PAGE);
    assert.equal(served.headers.get("cache-control"), "no-store");
    assert.equal(served.headers.get("x-postplan-draft-id"), draftId);
    assert.equal(served.headers.get("x-postplan-draft-version"), "1");
    assert.match(served.headers.get("content-security-policy"), /script-src 'none'/);

    const objectsBefore = await draftsObjectCount();
    const retry = await postJson("/api/uploads", { html: PAGE, draftId });
    assert.equal(retry.status, 200);
    const retryBody = await retry.json();
    assert.equal(retryBody.unchanged, true);
    assert.equal(retryBody.versionNumber, 1);
    assert.equal(await draftsObjectCount(), objectsBefore, "Identical content must not write R2");

    const updates = await Promise.all(
      [2, 3, 4].map((n) => postJson("/api/uploads", { html: `<title>v${n}</title><p>${n}</p>`, draftId })),
    );
    assert.deepEqual(updates.map((res) => res.status), [200, 200, 200]);
    const numbers = (await Promise.all(updates.map((res) => res.json()))).map((body) => body.versionNumber);
    assert.deepEqual(numbers.sort(), [2, 3, 4], "Concurrent updates must get unique version numbers");

    const historical = await request(`/d/${draftId}/v/1/raw`);
    assert.equal(await historical.text(), PAGE);

    const scripted = await postJson("/api/uploads", { html: "<title>s</title><script>document.title='x'</script>", draftId });
    assert.equal(scripted.status, 200);
    const scriptedPage = await request(`/d/${draftId}`);
    const csp = scriptedPage.headers.get("content-security-policy");
    assert.match(csp, /script-src 'unsafe-inline'/);
    assert.match(csp, /sandbox allow-scripts/);
    assert.doesNotMatch(csp, /allow-same-origin/);

    assert.equal((await postJson("/api/uploads", { html: PAGE, draftId: "doesnotexist" })).status, 404);
    assert.equal((await postJson("/api/uploads", "{not json")).status, 400);

    const badUtf8 = await request("/api/uploads", {
      method: "POST",
      headers: { ...owner, "content-type": "application/json" },
      body: new Uint8Array([...new TextEncoder().encode('{"html":"'), 0xff, ...new TextEncoder().encode('"}')]),
    });
    assert.equal(badUtf8.status, 400, "Malformed UTF-8 must be rejected, not replaced");

    const bomb = await postJson("/api/check", { html: "<b>".repeat(200_000) });
    assert.ok((await bomb.json()).issues.some((issue) => issue.code === "too-complex"));

    const deepLeaf = await postJson("/api/check", { html: `<title>t</title>${"<div>".repeat(508)}` });
    assert.equal((await deepLeaf.json()).ok, true, "A leaf at the depth limit is allowed");
  }

  // 4. Multi-page folders: trailing-slash redirects, subpages, and raw.
  {
    const files = [
      { path: "index.html", html: "<title>Site</title><a href='appendix.html'>a</a>" },
      { path: "appendix.html", html: "<title>Appendix</title>appendix" },
      { path: "guide/index.html", html: "<title>Guide</title>guide" },
    ];
    const created = await postJson("/api/uploads", { files, slug: "multi-site" });
    assert.equal(created.status, 201);
    const receipt = await created.json();
    assert.equal(receipt.publicUrl, `${ORIGIN}/d/multi-site`);
    assert.ok(receipt.versionUrl.endsWith("/v/1/"));
    assert.equal(receipt.pages.length, 3);

    const root = await request("/d/multi-site?x=1");
    assert.equal(root.status, 302);
    assert.equal(root.headers.get("location"), "/d/multi-site/?x=1");
    assert.equal((await request("/d/multi-site/")).status, 200);
    assert.equal(await (await request("/d/multi-site/appendix.html")).text(), files[1].html);
    assert.equal(await (await request("/d/multi-site/appendix")).text(), files[1].html);
    assert.equal((await request("/d/multi-site/guide")).headers.get("location"), "/d/multi-site/guide/");
    assert.equal(await (await request("/d/multi-site/guide/")).text(), files[2].html);
    assert.equal((await request("/d/multi-site/raw/")).headers.get("location"), "/d/multi-site/raw");
    assert.equal((await request("/d/multi-site/v/1")).headers.get("location"), "/d/multi-site/v/1/");
    assert.equal((await request("/d/multi-site/missing.html")).status, 404);

    const source = await request("/api/drafts/multi-site/source");
    assert.equal(source.status, 200);
    const sourceBody = await source.json();
    assert.equal(sourceBody.owned, false);
    assert.deepEqual(sourceBody.pages.map((page) => page.path), ["index.html", "appendix.html", "guide/index.html"]);
    assert.equal((await (await request("/api/drafts/multi-site/source", { headers: owner })).json()).owned, true);

    const badPath = await postJson("/api/check", { files: [{ path: "../x.html", html: "<title>x</title>" }] });
    assert.ok((await badPath.json()).issues.some((issue) => issue.code === "page-path"));
  }

  // 5. Slugs: format, conflicts, and orphan cleanup on a racing claim.
  {
    assert.equal((await postJson("/api/uploads", { html: PAGE, slug: "api" })).status, 422);
    const conflict = await postJson("/api/uploads", { html: PAGE, slug: "multi-site", draftId });
    assert.equal(conflict.status, 409);

    const slugCheck = await postJson("/api/check", { slug: "multi-site" });
    assert.equal((await slugCheck.json()).slug.status, "yours");

    // Same owner racing for a new slug: one creates (201); the other either
    // appends to it (200) or loses the claim (409) and deletes its R2 object.
    const objectsBefore = await draftsObjectCount();
    const racing = await Promise.all(
      ["<title>a</title>a", "<title>b</title>b"].map((html) => postJson("/api/uploads", { html, slug: "race-slug" })),
    );
    const statuses = racing.map((res) => res.status).sort();
    assert.equal(statuses[0], 201, `Expected one 201, got ${statuses}`);
    assert.ok([200, 409].includes(statuses[1]), `Expected 200 or 409 for the second claim, got ${statuses}`);
    assert.equal(
      await draftsObjectCount(),
      objectsBefore + (statuses[1] === 200 ? 2 : 1),
      "Only committed versions may keep R2 objects",
    );
  }

  // 5b. Delete races: guarded metadata update and conditional page inserts.
  {
    const repo = await server.ssrLoadModule("/src/server/modules/publish/repository.ts");
    const db = proxy.env.DB;
    const created = await (await postJson("/api/uploads", {
      files: [
        { path: "index.html", html: "<title>race</title>race" },
        { path: "two.html", html: "<title>two</title>two" },
      ],
    })).json();
    const draft = await db.prepare("SELECT * FROM drafts WHERE id = ?").bind(created.draftId).first();
    assert.equal((await request(`/api/drafts/${created.draftId}`, { method: "DELETE", headers: owner })).status, 200);

    const metadata = { title: "t", description: null, repoOrg: null, repoName: null, repoHost: null, slug: "revived" };
    assert.equal(
      await repo.updateDraftMetadata(db, draft.id, draft.account_id, draft.current_version_id, metadata),
      false,
      "Identical re-upload must not touch a deleted draft",
    );
    assert.equal((await db.prepare("SELECT slug FROM drafts WHERE id = ?").bind(draft.id).first()).slug, null);

    const results = await db.batch(repo.appendVersionStatements(db, {
      ...metadata,
      slug: null,
      draftId: draft.id,
      accountId: draft.account_id,
      apiKeyId: "key_bootstrap",
      versionId: "race-version",
      eventId: "race-event",
      objectKey: "unused",
      contentHash: "x",
      fileSize: 1,
      pageCount: 2,
      hasInlineScript: false,
      externalImageHosts: [],
      sourceIp: null, userAgent: null, cliVersion: null, gitBranch: null, gitCommitSha: null,
      gitCommitSubject: null, gitDirty: null, originalFilename: null, requestId: null, ciRunUrl: null, ciActor: null,
      metadataJson: "{}",
      pages: [{ path: "two.html", objectKey: "unused", contentHash: "x", fileSize: 1, title: null, hasInlineScript: false }],
      now: new Date().toISOString(),
    }));
    assert.equal(results[0].results.length, 0, "Append to a deleted draft must match nothing (-> 404), not fail the FK");
  }

  // 6. List, detail, favorite, disable, delete.
  {
    const list = await request("/api/drafts", { headers: owner });
    const { drafts } = await list.json();
    assert.ok(drafts.some((draft) => draft.draftId === draftId && draft.versionCount === 5));

    const favorite = await postJson(`/api/drafts/${draftId}/favorite`, { favorite: true });
    assert.equal(favorite.status, 200);
    const [first] = (await (await request("/api/drafts", { headers: owner })).json()).drafts;
    assert.equal(first.draftId, draftId, "Favorites sort first");
    assert.equal((await postJson(`/api/drafts/${draftId}/favorite`, { favorite: "yes" })).status, 400);

    const detail = await (await request(`/api/drafts/${draftId}`, { headers: owner })).json();
    assert.deepEqual(detail.versions.map((version) => version.versionNumber), [5, 4, 3, 2, 1]);

    assert.equal((await postJson(`/api/drafts/${draftId}/disable`, "")).status, 200);
    assert.equal((await request(`/d/${draftId}`)).status, 404);
    assert.equal((await request(`/d/${draftId}/v/1/raw`)).status, 404);

    const deleted = await request("/api/drafts/multi-site", { method: "DELETE", headers: owner });
    assert.equal(deleted.status, 404, "DELETE takes a draft ID, not a slug");
    const multiId = (await (await request("/api/drafts/multi-site", { headers: owner })).json()).draft.draftId;
    assert.equal((await request(`/api/drafts/${multiId}`, { method: "DELETE", headers: owner })).status, 200);
    assert.equal((await request("/d/multi-site/")).status, 404);
    const reclaimed = await postJson("/api/uploads", { html: PAGE, slug: "multi-site" });
    assert.equal(reclaimed.status, 201, "Deleting a draft frees its slug");
  }

  // 7. API keys: only AUTH_KEY_SECRET may mint or revoke; minted keys publish.
  {
    const minted = await postJson("/api/api-keys", { name: "agent" });
    assert.equal(minted.status, 201);
    const { token, apiKey } = await minted.json();
    assert.match(token, /^pp_/);
    const agent = { Authorization: `Bearer ${token}` };

    const me = await (await request("/api/me", { headers: agent })).json();
    assert.equal(me.apiKeyId, apiKey.id);
    assert.equal((await postJson("/api/uploads", { html: "<title>agent</title>" }, agent)).status, 201);
    assert.equal((await request("/api/r2/bindings", { headers: agent })).status, 401, "Publish keys are not storage keys");

    assert.equal((await postJson("/api/api-keys", {}, agent)).status, 403);
    assert.equal((await postJson(`/api/api-keys/${apiKey.id}/revoke`, {}, agent)).status, 403);
    assert.equal((await postJson("/api/api-keys/key_bootstrap/revoke", {})).status, 404);

    assert.equal((await postJson(`/api/api-keys/${apiKey.id}/revoke`, {})).status, 200);
    assert.equal((await request("/api/me", { headers: agent })).status, 401);
  }

  // 8. Misc routes.
  {
    const cliAuth = await request("/cli/auth");
    assert.equal(cliAuth.status, 200);
    assert.match(await cliAuth.text(), /AUTH_KEY_SECRET/);
    assert.equal((await request("/d/")).status, 404);
    assert.equal((await request("/api/unknown")).status, 404);
  }

  console.log("All publish tests passed");
} finally {
  await server.close();
  await proxy.dispose();
}
