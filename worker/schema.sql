-- Apply once before scheduling. Safe to re-run, including on an existing feed.
CREATE TABLE IF NOT EXISTS signal_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL,
  payload TEXT
);
INSERT OR IGNORE INTO signal_state (id, revision) VALUES (1, 0);
CREATE TABLE IF NOT EXISTS signal_log (
  id TEXT PRIMARY KEY,
  issued_ms INTEGER NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('open','closed','ambiguous')),
  record TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS single_open ON signal_log(state) WHERE state='open';
CREATE INDEX IF NOT EXISTS signal_history ON signal_log(state, issued_ms DESC);
