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
    get lastListOptions() {
      return lastListOptions;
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
      const record = store.get(key);
      return record ? toR2Object(record, false) : null;
    },
    async get(key) {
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

function createMockDb() {
  return {
    prepare() {
      return {
        bind() {
          return this;
        },
        async first() {
          return { 1: 1 };
        },
        async all() {
          return { results: [] };
        },
        async run() {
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
  const { buildBaseObjectName } = await server.ssrLoadModule("/src/client/utils/naming.ts");
  const { DEFAULT_UPLOAD_SETTINGS } = await server.ssrLoadModule("/src/shared/constants/index.ts");

  const bucketA = createMockR2Bucket({
    "2026/photo.png": { body: "png-bytes", contentType: "image/png" },
    "v1.0/app.txt": { body: "hello-v1", contentType: "text/plain" },
    "nested/sub/item.txt": { body: "nested-item", contentType: "text/plain" },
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

  const dbEnv = { ...baseEnv, DB: createMockDb() };

  // 1. Health & CORS
  {
    const res = await app.request("/", { headers: { Origin: "https://multy.example" } }, baseEnv);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
    assert.match(res.headers.get("Access-Control-Allow-Headers") ?? "", /authorization/i);
    assert.match(res.headers.get("Access-Control-Allow-Headers") ?? "", /x-api-key/i);

    const hzNoDb = await app.request("/healthz", {}, baseEnv);
    assert.equal(hzNoDb.status, 200);
    assert.deepEqual(await hzNoDb.json(), { ok: true, db: false });

    const hzDb = await app.request("/healthz", {}, dbEnv);
    assert.equal(hzDb.status, 200);
    assert.deepEqual(await hzDb.json(), { ok: true, db: true });

    const opt = await app.request("/api/r2/bindings", {
      method: "OPTIONS",
      headers: { Origin: "https://multy.example" },
    }, baseEnv);
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get("Access-Control-Allow-Origin"), "https://multy.example");
  }

  // 2. Auth: both x-api-key and Authorization: Bearer work; errors include CORS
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
      headers: { Authorization: "Bearer super-secret-key" },
    }, baseEnv);
    assert.equal(viaBearer.status, 200);
  }

  // 3. /cdn numeric & dotted folder fallback bug fix + explicit binding
  {
    const numeric = await app.request("/cdn/2026/photo.png", {}, baseEnv);
    assert.equal(numeric.status, 200);
    assert.equal(await numeric.text(), "png-bytes");

    const dotted = await app.request("/cdn/v1.0/app.txt", {}, baseEnv);
    assert.equal(dotted.status, 200);
    assert.equal(await dotted.text(), "hello-v1");

    const headNumeric = await app.request("/cdn/2026/photo.png", { method: "HEAD" }, baseEnv);
    assert.equal(headNumeric.status, 200);
    assert.ok(headNumeric.headers.get("etag"));

    const explicit = await app.request("/cdn/BUCKET_B/notes.txt", {}, baseEnv);
    assert.equal(explicit.status, 200);
    assert.equal(await explicit.text(), "from-bucket-b");
  }

  // 5. /api/r2 list (prefix, delimiter, limit), PUT (If-None-Match, JSON accept, folder trailing slash), invalid binding check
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

    const putFolder = await app.request("/api/r2/reports/", {
      method: "PUT",
      headers: {
        "x-api-key": "super-secret-key",
        "content-type": "application/x-directory",
      },
      body: "",
    }, baseEnv);
    assert.equal(putFolder.status, 200);
    assert.equal(await putFolder.text(), "Done");
    assert.ok(await bucketA.head("reports/"), "Folder trailing slash must be preserved");
  }

  // 6. Optional DB guard, JSON validation, and non-greedy /api routing
  {
    const noDb = await app.request("/api/buckets", {
      headers: { Authorization: "Bearer super-secret-key" },
    }, baseEnv);
    assert.equal(noDb.status, 501);
    assert.deepEqual(await noDb.json(), {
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

    // Unmounted /api/* paths must NOT be swallowed by /api/buckets auth
    const unknownApi = await app.request("/api/unknown", {}, baseEnv);
    assert.equal(unknownApi.status, 404);
    assert.deepEqual(await unknownApi.json(), { error: "API route not found" });
  }

  // 7. Client upload naming bug fix (no extension rewrite when image processing is off)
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
  }

  console.log("All server & upload tests passed");
} finally {
  await server.close();
}
