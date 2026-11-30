-- Publishing (postplan@0.0.6-compatible) control plane.
-- Report HTML lives in the private `DRAFTS` R2 binding; these tables track
-- ownership, versions, pages, and API keys. Booleans are INTEGER 0/1.

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  flags_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  slug TEXT,
  title TEXT NOT NULL,
  description TEXT,
  current_version_id TEXT,
  version_seq INTEGER NOT NULL DEFAULT 0,
  repo_org TEXT,
  repo_name TEXT,
  repo_host TEXT,
  favorited_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  disabled_at TEXT,
  disabled_reason TEXT
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS drafts_slug_idx ON drafts(slug);
CREATE INDEX IF NOT EXISTS drafts_account_id_idx ON drafts(account_id);

CREATE TABLE IF NOT EXISTS draft_versions (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id),
  version_number INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 1,
  created_by_api_key_id TEXT NOT NULL REFERENCES api_keys(id),
  source_ip TEXT,
  user_agent TEXT,
  cli_version TEXT,
  git_branch TEXT,
  git_commit_sha TEXT,
  git_commit_subject TEXT,
  git_dirty INTEGER CHECK (git_dirty IN (0, 1) OR git_dirty IS NULL),
  original_filename TEXT,
  request_id TEXT,
  has_inline_script INTEGER NOT NULL DEFAULT 0 CHECK (has_inline_script IN (0, 1)),
  external_image_hosts TEXT NOT NULL DEFAULT '[]',
  ci_run_url TEXT,
  ci_actor TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (draft_id, version_number)
) STRICT;

-- Pages of a multi-page version other than index.html (which stays on
-- draft_versions.object_key), so single-page versions need no rows here.
CREATE TABLE IF NOT EXISTS draft_pages (
  draft_version_id TEXT NOT NULL REFERENCES draft_versions(id),
  path TEXT NOT NULL,
  object_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  title TEXT,
  has_inline_script INTEGER NOT NULL DEFAULT 0 CHECK (has_inline_script IN (0, 1)),
  PRIMARY KEY (draft_version_id, path)
) STRICT;

CREATE TABLE IF NOT EXISTS upload_events (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL REFERENCES drafts(id),
  draft_version_id TEXT REFERENCES draft_versions(id),
  api_key_id TEXT NOT NULL REFERENCES api_keys(id),
  event_type TEXT NOT NULL,
  source_ip TEXT,
  user_agent TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS draft_versions_draft_id_idx ON draft_versions(draft_id);
CREATE INDEX IF NOT EXISTS upload_events_draft_id_idx ON upload_events(draft_id);

-- The Worker owner's account. `AUTH_KEY_SECRET` authenticates as `key_bootstrap`;
-- its key_hash is a sentinel that can never equal a SHA-256 token hash.
INSERT OR IGNORE INTO accounts (id, name, flags_json, created_at, updated_at)
VALUES (
  'acct_bootstrap',
  'Worker Owner',
  '["custom-urls"]',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

INSERT OR IGNORE INTO api_keys (id, account_id, name, key_hash, created_at)
VALUES (
  'key_bootstrap',
  'acct_bootstrap',
  'AUTH_KEY_SECRET',
  'bootstrap-sentinel',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);
