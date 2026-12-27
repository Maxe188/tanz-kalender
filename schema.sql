CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titel TEXT NOT NULL,
  art TEXT NOT NULL CHECK (art IN ('ball', 'tanzabend', 'sonstiges')),
  datum TEXT NOT NULL,
  einlass TEXT,
  beginn TEXT,
  ort_name TEXT NOT NULL,
  strasse TEXT,
  stadt TEXT NOT NULL,
  bundesland TEXT NOT NULL,
  preis TEXT,
  veranstalter TEXT,
  beschreibung TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS events_status_datum_idx ON events (status, datum);

CREATE TABLE IF NOT EXISTS submission_limits (
  client_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  submissions INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_login_limits (
  client_hash TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  failed_attempts INTEGER NOT NULL
);
