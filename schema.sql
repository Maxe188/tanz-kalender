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
