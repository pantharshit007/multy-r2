import assert from "node:assert/strict";
import { createServer } from "vite";

function createMockR2Bucket(initial = {}) {
  const store = new Map();
  for (const [key, entry] of Object.entries(initial)) {
    const body = typeof entry === "string" ? entry : entry.body;
    const contentType = typeof entry === "string" ? undefined : entry.contentType;
    store.set(key, {
      key,
      body: new TextEncoder().encode(body),
      httpMetadata: contentType ? { contentType } : {},
      customMetadata: {},
      etag: `etag-${key}`,
      httpEtag: `"etag-${key}"`,
      uploaded: new Date("2026-11-29T00:00:00.000Z"),
    });
  }

  let listCalls = 0;
  let headCalls = 0;
  let getCalls = 0;
  let lastListOptions = null;

  const toR2Object = (record, includeBody) => {
    const base = {
      key: record.key,
      size: record.body.byteLength,
      etag: record.etag,
      httpEtag: record.httpEtag,
      uploaded: record.uploaded,
      httpMetadata: record.httpMetadata,
      customMetadata: record.customMetadata,
      writeHttpMetadata(headers) {
        if (record.httpMetadata?.contentType) {
          headers.set("content-type", record.httpMetadata.contentType);
        }
      },
    };
    if (!includeBody) return base;
    return {
      ...base,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(record.body);
          controller.close();
        },
      }),
    };
  };

  return {
    get listCalls() {
      return listCalls;
    },
    get headCalls() {
      return headCalls;
    },
    get getCalls() {
      return getCalls;
    },
    get lastListOptions() {
      return lastListOptions;
    },
    has(key) {
      return store.has(key);
    },
    async list(options = {}) {
      listCalls += 1;
      lastListOptions = options;
      const prefix = options.prefix ?? "";
      const delimiter = options.delimiter ?? "";
      const limit = options.limit ?? 1000;
      const objects = [];
      const delimited = new Set();

      for (const record of store.values()) {
        if (prefix && !record.key.startsWith(prefix)) continue;
        if (delimiter) {
          const rest = record.key.slice(prefix.length);
          const idx = rest.indexOf(delimiter);
          if (idx >= 0) {
            delimited.add(prefix + rest.slice(0, idx + delimiter.length));
            continue;
          }
        }
        objects.push(toR2Object(record, false));
      }

      return {
        objects: objects.slice(0, limit),
        truncated: objects.length > limit,
        cursor: objects.length > limit ? "next-cursor" : undefined,
        delimitedPrefixes: [...delimited].sort(),
      };
    },
    async head(key) {
      headCalls += 1;
      const record = store.get(key);
      return record ? toR2Object(record, false) : null;
    },
    async get(key) {
      getCalls += 1;
      const record = store.get(key);
      return record ? toR2Object(record, true) : null;
    },
    async put(key, value, options = {}) {
      if (options.onlyIf?.etagDoesNotMatch === "*" && store.has(key)) {
        return null;
      }
      let bytes = new Uint8Array();
      if (value instanceof ReadableStream) {
        bytes = new Uint8Array(await new Response(value).arrayBuffer());
      } else if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value);
      } else if (value instanceof Blob) {
        bytes = new Uint8Array(await value.arrayBuffer());
      }
      const record = {
        key,
        body: bytes,
        httpMetadata: options.httpMetadata ?? {},
        customMetadata: options.customMetadata ?? {},
        etag: `etag-${key}-${bytes.byteLength}`,
        httpEtag: `"etag-${key}-${bytes.byteLength}"`,
        uploaded: new Date("2026-11-29T00:00:00.000Z"),
      };
      store.set(key, record);
      return toR2Object(record, false);
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function createMockDb(initialBuckets = []) {
  const buckets = new Map(initialBuckets.map((row) => [row.id, row]));
  let queryCalls = 0;

  return {
    get queryCalls() {
      return queryCalls;
    },
    prepare(sql) {
      let bound = [];
      return {
        bind(...args) {
          bound = args;
          return this;
        },
        async first() {
          queryCalls += 1;
          if (sql.includes("SELECT 1")) return { 1: 1 };
          if (sql.includes("WHERE id = ?")) return buckets.get(bound[0]) ?? null;
          return null;
        },
        async all() {
          queryCalls += 1;
          return { results: [...buckets.values()] };
        },
        async run() {
          queryCalls += 1;
          return { success: true };
        },
      };
    },
  };
}

const server = await createServer({
  mode: "development",
  server: { middlewareMode: true },
  appType: "custom",
});

try {
  const { app } = await server.ssrLoadModule("/src/server/app.ts");
  const { buildBaseObjectName, buildRandomObjectName, generateAlphanumericId } = await server.ssrLoadModule("/src/client/utils/naming.ts");
  const { DEFAULT_UPLOAD_SETTINGS } = await server.ssrLoadModule("/src/shared/constants/index.ts");
  const { sanitizeKey } = await server.ssrLoadModule("/src/shared/utils/objectKeys.ts");

  const bucketA = createMockR2Bucket({
    "2026/photo.png": { body: "png-bytes", contentType: "image/png" },
    "v1.0/app.txt": { body: "hello-v1", contentType: "text/plain" },
    "nested/sub/item.txt": { body: "nested-item", contentType: "text/plain" },
    "reports": { body: "file-no-slash", contentType: "text/plain" },
    "reports/": { body: "single-slash", contentType: "application/x-directory" },
    "reports//": { body: "double-slash", contentType: "text/plain" },
  });
  const bucketB = createMockR2Bucket({
    "notes.txt": { body: "from-bucket-b", contentType: "text/plain" },
  });

  const baseEnv = {
    AUTH_KEY_SECRET: "super-secret-key",
    PRIVATE_LINK_SECRET: "signing-secret-key",
    BUCKET_A: bucketA,
    BUCKET_B: bucketB,
  };

  const mockDb = createMockDb([
    {
      id: "b1",
      name: "Primary",
      binding_name: "BUCKET_A",
      endpoint: null,
      custom_domain: "https://cdn.example.com",
      access_mode: "public",
      sort_order: 0,
      created_at: "2026-11-29T00:00:00.000Z",
      updated_at: "2026-11-29T00:00:00.000Z",
    },
  ]);
  const dbEnv = { ...baseEnv, DB: mockDb };

  // 1. Health, /healthz D1 probe gating, & CORS
  {
    const res = await app.request("/", { headers: { Origin: "https://multy.example" } }, baseEnv);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
    assert.match(res.headers.get("Access-Control-Allow-Headers") ?? "", /authorization/i);
    assert.match(res.headers.get("Access-Control-Allow-Headers") ?? "", /x-api-key/i);

    const hzNoDb = await app.request("/healthz", {}, baseEnv);
    assert.equal(hzNoDb.status, 200);
    assert.deepEqual(await hzNoDb.json(), { ok: true, db: false });

    const queriesBefore = mockDb.queryCalls;
    const hzDb = await app.request("/healthz", {}, dbEnv);
    assert.equal(hzDb.status, 200);
    assert.deepEqual(await hzDb.json(), { ok: true, db: true });
    assert.equal(mockDb.queryCalls, queriesBefore, "/healthz must not query D1 unless ?probe=true");

    const hzProbe = await app.request("/healthz?probe=true", {}, dbEnv);
    assert.equal(hzProbe.status, 200);
    assert.equal(mockDb.queryCalls, queriesBefore + 1, "/healthz?probe=true should probe D1");

    const opt = await app.request("/api/r2/bindings", {
      method: "OPTIONS",
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
  }

  // 2. Auth: x-api-key, Authorization: Bearer, and fallback when Bearer is invalid
  {
    const unauth = await app.request("/api/r2/bindings", {
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(unauth.status, 401);
    assert.equal(unauth.headers.get("Access-Control-Allow-Origin"), "https://multy.example");

    const viaApiKey = await app.request("/api/r2/bindings", {
      headers: { "x-api-key": "super-secret-key" },
    }, baseEnv);
    assert.equal(viaApiKey.status, 200);
    const bindings = await viaApiKey.json();
    assert.deepEqual(
      bindings.map((b) => b.bindingName),
      ["BUCKET_A", "BUCKET_B"],
    );
    assert.equal(bucketA.listCalls, 0, "Default binding discovery must not burn Class A list probes");

    const viaBearer = await app.request("/api/r2/bindings", {
      headers: { Authorization: "bearer super-secret-key" },
    }, baseEnv);
    assert.equal(viaBearer.status, 200);

    const badBearerValidApiKey = await app.request("/api/r2/bindings", {
      headers: {
        Authorization: "Bearer wrong-token",
        "x-api-key": "super-secret-key",
      },
    }, baseEnv);
    assert.equal(badBearerValidApiKey.status, 200, "Bad Bearer header must not mask a valid x-api-key");
  }

  // 3. HEAD dispatch regression test (auth enforced on /api/r2, calls bucket.head() not bucket.get())
  {
    const getBefore = bucketA.getCalls;
    const headBefore = bucketA.headCalls;

    const unauthHead = await app.request("/api/r2/2026/photo.png", { method: "HEAD" }, baseEnv);
    assert.equal(unauthHead.status, 401, "HEAD /api/r2/:key must require auth");
    assert.equal(bucketA.getCalls, getBefore, "Unauthenticated HEAD must never call bucket.get()");

    const authHead = await app.request("/api/r2/2026/photo.png", {
      method: "HEAD",
      headers: { "x-api-key": "super-secret-key", Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(authHead.status, 200);
    assert.equal(bucketA.headCalls, headBefore + 1, "HEAD /api/r2/:key must call bucket.head()");
    assert.equal(bucketA.getCalls, getBefore, "HEAD /api/r2/:key must not call bucket.get()");
    assert.equal(authHead.headers.get("content-length"), "9");
    assert.equal(authHead.headers.get("x-content-type-options"), "nosniff");
    assert.equal(authHead.headers.get("Access-Control-Allow-Origin"), "https://multy.example");

    const cdnHead = await app.request("/cdn/2026/photo.png", { method: "HEAD" }, baseEnv);
    assert.equal(cdnHead.status, 200);
    assert.equal(bucketA.headCalls, headBefore + 2, "HEAD /cdn/:key must call bucket.head()");
    assert.equal(bucketA.getCalls, getBefore, "HEAD /cdn/:key must not call bucket.get()");
  }

  // 4. /cdn numeric & dotted folder fallback + scoped /api/r2/bucket/BUCKET_B + CORS on streams/404/204
  {
    const numeric = await app.request("/cdn/2026/photo.png", {
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(numeric.status, 200);
    assert.equal(await numeric.text(), "png-bytes");
    assert.equal(numeric.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
    assert.equal(numeric.headers.get("x-content-type-options"), "nosniff");
    assert.equal(numeric.headers.get("content-length"), "9");

    const dotted = await app.request("/cdn/v1.0/app.txt", {}, baseEnv);
    assert.equal(dotted.status, 200);
    assert.equal(await dotted.text(), "hello-v1");

    const explicitCdn = await app.request("/cdn/BUCKET_B/notes.txt", {}, baseEnv);
    assert.equal(explicitCdn.status, 200);
    assert.equal(await explicitCdn.text(), "from-bucket-b");

    const scopedR2Get = await app.request("/api/r2/bucket/BUCKET_B/notes.txt", {
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(scopedR2Get.status, 200);
    assert.equal(await scopedR2Get.text(), "from-bucket-b");
    assert.equal(scopedR2Get.headers.get("Access-Control-Allow-Origin"), "https://multy.example");

    const textNotFound = await app.request("/cdn/does-not-exist.txt", {
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(textNotFound.status, 404);
    assert.equal(textNotFound.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
  }

  // 5. Trailing-slash & double-slash exact preservation across /cdn, /api/r2, and /api/buckets
  {
    const cdnSingle = await app.request("/cdn/reports/", {}, baseEnv);
    assert.equal(cdnSingle.status, 200);
    assert.equal(await cdnSingle.text(), "single-slash");

    const cdnDouble = await app.request("/cdn/reports//", {}, baseEnv);
    assert.equal(cdnDouble.status, 200);
    assert.equal(await cdnDouble.text(), "double-slash");

    const delDouble = await app.request("/api/r2/reports//", {
      method: "DELETE",
      headers: { "x-api-key": "super-secret-key", Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(delDouble.status, 204);
    assert.equal(delDouble.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
    assert.equal(bucketA.has("reports//"), false, "DELETE /api/r2/reports// must delete reports//");
    assert.equal(bucketA.has("reports/"), true, "DELETE /api/r2/reports// must not delete reports/");

    // Signed link round-trip for trailing-slash key on /api/buckets (no API key on signed fetch)
    const linkRes = await app.request("/api/buckets/b1/private-link/reports/", {
      headers: { Authorization: "Bearer super-secret-key" },
    }, dbEnv);
    assert.equal(linkRes.status, 200);
    const { url: signedUrl } = await linkRes.json();
    const signedPathAndQuery = new URL(signedUrl).pathname + new URL(signedUrl).search;
    const signedFetch = await app.request(signedPathAndQuery, {}, dbEnv);
    assert.equal(signedFetch.status, 200);
    assert.equal(await signedFetch.text(), "single-slash", "Signed link must serve reports/, not reports");

    // Delete trailing-slash folder placeholder via /api/buckets without deleting `reports`
    const delBucketFolder = await app.request("/api/buckets/b1/objects/reports/", {
      method: "DELETE",
      headers: { Authorization: "Bearer super-secret-key" },
    }, dbEnv);
    assert.equal(delBucketFolder.status, 200);
    assert.equal(bucketA.has("reports/"), false, "DELETE /api/buckets/b1/objects/reports/ must delete reports/");
    assert.equal(bucketA.has("reports"), true, "DELETE /api/buckets/b1/objects/reports/ must not delete reports");
  }

  // 6. Default bucket safety & blank explicit scope rejection
  {
    const photosBucket = createMockR2Bucket({ "pic.png": { body: "photo", contentType: "image/png" } });
    const privateBucket = createMockR2Bucket({ "secret.txt": { body: "secret", contentType: "text/plain" } });

    const multiUnscopedEnv = {
      AUTH_KEY_SECRET: "super-secret-key",
      PHOTOS: photosBucket,
      PRIVATE_DOCS: privateBucket,
    };
    const ambiguous = await app.request("/cdn/pic.png", {}, multiUnscopedEnv);
    assert.equal(ambiguous.status, 500, "Unscoped default must fail when no standard or explicit default is set");

    const badDefaultEnv = {
      ...baseEnv,
      DEFAULT_BUCKET_BINDING: "TYPO_BUCKET",
    };
    const badDefault = await app.request("/cdn/2026/photo.png", {}, badDefaultEnv);
    assert.equal(badDefault.status, 500, "Invalid DEFAULT_BUCKET_BINDING must fail fast, not fall through");

    const explicitDefaultEnv = {
      ...multiUnscopedEnv,
      DEFAULT_BUCKET_BINDING: "PHOTOS",
    };
    const explicitDefault = await app.request("/cdn/pic.png", {}, explicitDefaultEnv);
    assert.equal(explicitDefault.status, 200);
    assert.equal(await explicitDefault.text(), "photo");

    const blankScope = await app.request("/api/r2/bucket/%20", {}, baseEnv);
    assert.equal(blankScope.status, 400, "Blank explicit binding scope must return 400");
  }

  // 7. /api/r2 list, PUT (If-None-Match, JSON accept, double-dot filenames, traversal rejection)
  {
    const badScope = await app.request("/api/r2/bucket/NO_SUCH_BUCKET", {}, baseEnv);
    assert.equal(badScope.status, 400);

    const listPrefixed = await app.request("/api/r2?prefix=nested/&delimiter=/&limit=25", {
      method: "PATCH",
      headers: { Authorization: "Bearer super-secret-key" },
    }, baseEnv);
    assert.equal(listPrefixed.status, 200);
    const listJson = await listPrefixed.json();
    assert.deepEqual(listJson.delimitedPrefixes, ["nested/sub/"]);
    assert.equal(bucketA.lastListOptions.limit, 25);

    const dupSkip = await app.request("/api/r2/2026/photo.png", {
      method: "PUT",
      headers: {
        "x-api-key": "super-secret-key",
        "if-none-match": "*",
        "content-type": "image/png",
      },
      body: "new-bytes",
    }, baseEnv);
    assert.equal(dupSkip.status, 412);

    const putJson = await app.request("/api/r2/2026/fresh.txt", {
      method: "PUT",
      headers: {
        Authorization: "Bearer super-secret-key",
        Accept: "application/json",
        "content-type": "text/plain",
      },
      body: "hello",
    }, baseEnv);
    assert.equal(putJson.status, 200);
    const putMeta = await putJson.json();
    assert.equal(putMeta.key, "2026/fresh.txt");
    assert.equal(putMeta.size, 5);

    const putDoubleDotName = await app.request("/api/r2/report..final.txt", {
      method: "PUT",
      headers: { "x-api-key": "super-secret-key", "content-type": "text/plain" },
      body: "ok",
    }, baseEnv);
    assert.equal(putDoubleDotName.status, 200, "Filenames containing '..' must be allowed");

    const putTraversal = await app.request("/api/r2/a%2F..%2Fsecret.txt", {
      method: "PUT",
      headers: { "x-api-key": "super-secret-key", "content-type": "text/plain" },
      body: "bad",
    }, baseEnv);
    assert.equal(putTraversal.status, 400, "Dot-segment traversal must be rejected");

    const putDot = await app.request("/api/r2/a%2F.%2Fb", {
      method: "PUT",
      headers: { "x-api-key": "super-secret-key", "content-type": "text/plain" },
      body: "bad",
    }, baseEnv);
    assert.equal(putDot.status, 400, "Single-dot segment must be rejected");

    assert.equal(sanitizeKey(" /foo "), "foo");
    assert.equal(sanitizeKey("report..final.txt"), "report..final.txt");
    assert.equal(sanitizeKey("..hidden"), "..hidden");
    assert.throws(() => sanitizeKey("."));
    assert.throws(() => sanitizeKey(".."));
    assert.throws(() => sanitizeKey("a/../b"));
  }

  // 8. Auth-before-DB ordering, optional DB guard, JSON validation, and non-greedy /api routing
  {
    const unauthNoDb = await app.request("/api/buckets", {}, baseEnv);
    assert.equal(unauthNoDb.status, 401, "Unauthenticated /api/buckets must return 401 even when DB is unbound");

    const authNoDb = await app.request("/api/buckets", {
      headers: { Authorization: "Bearer super-secret-key" },
    }, baseEnv);
    assert.equal(authNoDb.status, 501);
    assert.deepEqual(await authNoDb.json(), {
      error: "D1 database binding 'DB' is not configured on this Worker",
    });

    const nullBody = await app.request("/api/buckets", {
      method: "POST",
      headers: {
        Authorization: "Bearer super-secret-key",
        "content-type": "application/json",
      },
      body: "null",
    }, dbEnv);
    assert.equal(nullBody.status, 400);
    assert.deepEqual(await nullBody.json(), { error: "Expected a JSON object body" });

    const unknownApi = await app.request("/api/unknown", {
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(unknownApi.status, 404);
    assert.equal(unknownApi.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
    assert.deepEqual(await unknownApi.json(), { error: "API route not found" });
  }

  // 9. Client upload naming bug fix
  {
    const fakePng = { name: "diagram.png", type: "image/png" };
    const noProcessSettings = {
      ...DEFAULT_UPLOAD_SETTINGS,
      imageUploadSettings: {
        ...DEFAULT_UPLOAD_SETTINGS.imageUploadSettings,
        compressImagesBeforeUploading: false,
        removeExif: false,
        outputFormat: "webp",
      },
    };
    assert.equal(buildBaseObjectName(fakePng, "", noProcessSettings), "diagram.png");
    assert.equal(buildBaseObjectName(fakePng, "", DEFAULT_UPLOAD_SETTINGS), "diagram.webp");

    const id = generateAlphanumericId();
    assert.match(id, /^[a-z0-9]{10}$/);

    const randomWebp = buildRandomObjectName(fakePng, DEFAULT_UPLOAD_SETTINGS);
    assert.match(randomWebp, /^[a-z0-9]{10}\.webp$/);

    const randomPng = buildRandomObjectName(fakePng, noProcessSettings);
    assert.match(randomPng, /^[a-z0-9]{10}\.png$/);

    const randomSubfolder = buildRandomObjectName(fakePng, DEFAULT_UPLOAD_SETTINGS, "assets/duolingo.webp");
    assert.match(randomSubfolder, /^assets\/[a-z0-9]{10}\.webp$/);

    const randomNoExt = buildRandomObjectName({ name: "README", type: "text/plain" }, DEFAULT_UPLOAD_SETTINGS);
    assert.match(randomNoExt, /^[a-z0-9]{10}$/);
  }

  console.log("All server & upload tests passed");
} finally {
  await server.close();
}
