CREATE TABLE applications (
  email TEXT PRIMARY KEY,
  stage_name TEXT NOT NULL,
  role TEXT NOT NULL,
  city TEXT NOT NULL,
  streaming_url TEXT NOT NULL,
  epk_url TEXT,
  status TEXT NOT NULL,
  consent_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX applications_status ON applications(status);
