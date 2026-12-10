-- Example schema. User-owned rows are always scoped by email (the verified
-- Access JWT email). Never serve or mutate another user's rows.
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (email) REFERENCES users(email)
);
CREATE INDEX IF NOT EXISTS idx_notes_email ON notes(email, updated_at DESC);
