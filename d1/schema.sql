-- Cloudflare D1 (SQLite) Schema for 가족 관계도 스튜디오
-- All family tree data is stored privately in D1 by unique UUID (never in public files).

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  kakao_id TEXT UNIQUE,
  username TEXT UNIQUE,
  password_hash TEXT,
  password_salt TEXT,
  nickname TEXT NOT NULL,
  avatar_url TEXT DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS device_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS family_trees (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  owner_id TEXT NOT NULL,
  home_person_id TEXT,
  people_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tree_members (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  allowed_clan_ids TEXT NOT NULL DEFAULT '[]',
  joined_at TEXT NOT NULL,
  UNIQUE(tree_id, user_id),
  FOREIGN KEY (tree_id) REFERENCES family_trees(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tree_invites (
  code TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')) DEFAULT 'viewer',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tree_id) REFERENCES family_trees(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clan_access_requests (
  id TEXT PRIMARY KEY,
  tree_id TEXT NOT NULL,
  requester_id TEXT NOT NULL,
  requester_name TEXT NOT NULL,
  focal_person_id TEXT NOT NULL,
  clan_label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  FOREIGN KEY (tree_id) REFERENCES family_trees(id) ON DELETE CASCADE,
  FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tree_members_user ON tree_members(user_id);
CREATE INDEX IF NOT EXISTS idx_tree_members_tree ON tree_members(tree_id);
CREATE INDEX IF NOT EXISTS idx_requests_tree ON clan_access_requests(tree_id);
CREATE INDEX IF NOT EXISTS idx_requests_requester ON clan_access_requests(requester_id);
