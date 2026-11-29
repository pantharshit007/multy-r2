import type { AccessMode, Bucket, BucketInput, BucketPatchInput } from "../../../shared";
import { ApiError } from "../../core/errors";
import { normalizeUrl } from "./validator";

interface DbBucketRow {
  id: string;
  name: string;
  binding_name: string | null;
  endpoint: string | null;
  custom_domain: string | null;
  access_mode: AccessMode;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export async function listBucketRecords(db: D1Database): Promise<Bucket[]> {
  const result = await db
    .prepare("SELECT * FROM buckets ORDER BY sort_order ASC, name COLLATE NOCASE ASC")
    .all<DbBucketRow>();

  return (result.results ?? []).map(toBucket);
}

export async function getBucketRecord(db: D1Database, id: string): Promise<Bucket> {
  const row = await db.prepare("SELECT * FROM buckets WHERE id = ?").bind(id).first<DbBucketRow>();
  if (!row) {
    throw new ApiError(404, "Bucket not found");
  }
  return toBucket(row);
}

export async function createBucketRecord(db: D1Database, input: Required<BucketInput>): Promise<Bucket> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO buckets (id, name, binding_name, endpoint, custom_domain, access_mode, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.name,
      input.bindingName,
      input.endpoint,
      input.customDomain,
      input.accessMode,
      input.sortOrder,
      now,
      now,
    )
    .run();

  return getBucketRecord(db, id);
}

export async function updateBucketRecord(
  db: D1Database,
  bucketId: string,
  patch: BucketPatchInput,
): Promise<Bucket> {
  const current = await getBucketRecord(db, bucketId);
  const next = { ...current, ...patch };
  const now = new Date().toISOString();

  await db
    .prepare(
      `UPDATE buckets
       SET name = ?, binding_name = ?, endpoint = ?, custom_domain = ?, access_mode = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      next.name,
      next.bindingName,
      next.endpoint,
      next.customDomain,
      next.accessMode,
      next.sortOrder,
      now,
      bucketId,
    )
    .run();

  return getBucketRecord(db, bucketId);
}

export async function deleteBucketRecord(db: D1Database, bucketId: string): Promise<void> {
  await getBucketRecord(db, bucketId);
  await db.prepare("DELETE FROM buckets WHERE id = ?").bind(bucketId).run();
}

function toBucket(row: DbBucketRow): Bucket {
  const endpoint = normalizeUrl(row.endpoint);
  const customDomain = normalizeUrl(row.custom_domain);
  const publicBaseUrl = customDomain ?? endpoint;
  const connectionMode = row.binding_name
    ? "binding"
    : endpoint || customDomain
      ? "endpoint"
      : "unconfigured";

  return {
    id: row.id,
    name: row.name,
    bindingName: row.binding_name,
    endpoint,
    customDomain,
    accessMode: row.access_mode,
    sortOrder: row.sort_order,
    publicBaseUrl,
    connectionMode,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
