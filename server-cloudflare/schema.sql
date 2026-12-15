-- LabCore 云端同步 · D1 表结构
-- 建库后执行一次：wrangler d1 execute labcore --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  username   TEXT UNIQUE NOT NULL,
  name       TEXT NOT NULL,
  salt       TEXT NOT NULL,
  hash       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tokens (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id);

CREATE TABLE IF NOT EXISTS records (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  user_name   TEXT,
  name        TEXT,
  result      TEXT,
  unit        TEXT,
  time        TEXT,
  expr        TEXT,
  visibility  TEXT NOT NULL DEFAULT 'team',
  updated_at  INTEGER NOT NULL,
  server_at   INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_records_server ON records(server_at);
CREATE INDEX IF NOT EXISTS idx_records_updated ON records(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_records_user ON records(user_id, deleted);

CREATE TABLE IF NOT EXISTS formulas (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  name       TEXT,
  expr       TEXT,
  unit       TEXT,
  cat        TEXT,
  vars       TEXT,
  updated_at INTEGER NOT NULL,
  server_at  INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_formulas_server ON formulas(server_at);

CREATE TABLE IF NOT EXISTS login_fails (
  username TEXT PRIMARY KEY,
  count    INTEGER NOT NULL DEFAULT 0,
  until    INTEGER NOT NULL DEFAULT 0
);
