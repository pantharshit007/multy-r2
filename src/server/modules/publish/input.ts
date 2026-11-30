import { MAX_LONG_TEXT_LENGTH, MAX_METADATA_TEXT_LENGTH } from "../../config/constants";
import type { UploadMetadata, UploadPageInput } from "../../types";

/** Trims a client string to `maxLength`, returning null for blanks and non-strings. */
export function cleanText(value: unknown, maxLength = MAX_METADATA_TEXT_LENGTH): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

/** An upload is one document (`html`) or a folder of pages (`files`). */
export function requestPages(body: Record<string, unknown>): UploadPageInput[] {
  if (Array.isArray(body.files)) {
    return body.files.map((file: unknown) => {
      const page = file && typeof file === "object" ? (file as Record<string, unknown>) : {};
      return { path: page.path, html: page.html };
    });
  }
  return [{ path: "index.html", html: body.html }];
}

/** True when the body carries upload content (used by `/api/check` to decide whether to validate). */
export function hasUploadContent(body: Record<string, unknown>): boolean {
  return body.html !== undefined || body.files !== undefined;
}

/** Normalizes client-supplied git/CI provenance (audit data only). */
export function normalizeMetadata(value: unknown): UploadMetadata {
  const metadata = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    repoOrg: cleanText(metadata.repoOrg),
    repoName: cleanText(metadata.repoName),
    repoHost: cleanText(metadata.repoHost),
    cliVersion: cleanText(metadata.cliVersion),
    gitBranch: cleanText(metadata.gitBranch),
    gitCommitSha: cleanText(metadata.gitCommitSha),
    gitCommitSubject: cleanText(metadata.gitCommitSubject),
    gitDirty: typeof metadata.gitDirty === "boolean" ? metadata.gitDirty : null,
    ciRunUrl: cleanText(metadata.ciRunUrl, MAX_LONG_TEXT_LENGTH),
    ciActor: cleanText(metadata.ciActor),
    ciProvider: cleanText(metadata.ciProvider),
    fileSha256: cleanText(metadata.fileSha256),
  };
}
