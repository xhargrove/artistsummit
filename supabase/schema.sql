-- Artist Summit tables. The public API roles cannot read or write these rows.
-- The Node server connects with the database password and is the only writer.

CREATE TABLE IF NOT EXISTS signups (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tickets INTEGER NOT NULL,
  updates INTEGER NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  tickets_consent_at TEXT,
  updates_consent_at TEXT,
  tickets_suppressed_at TEXT,
  updates_suppressed_at TEXT
);

CREATE TABLE IF NOT EXISTS outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  preference TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS outbox_status ON outbox(status);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  pass_id TEXT NOT NULL,
  currency TEXT NOT NULL,
  unit_amount INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  cancelled_at TEXT,
  refunded_at TEXT
);
CREATE INDEX IF NOT EXISTS orders_pass_status ON orders(pass_id, status);

CREATE TABLE IF NOT EXISTS admissions (
  code TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  issued_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  order_id TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS applications (
  email TEXT PRIMARY KEY,
  stage_name TEXT NOT NULL,
  role TEXT NOT NULL,
  city TEXT NOT NULL,
  streaming_url TEXT NOT NULL,
  epk_url TEXT,
  instagram_url TEXT,
  status TEXT NOT NULL,
  consent_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS applications_status ON applications(status);
ALTER TABLE applications ADD COLUMN IF NOT EXISTS instagram_url TEXT;

CREATE TABLE IF NOT EXISTS ticket_listings (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  venue_address TEXT NOT NULL,
  event_date TEXT NOT NULL,
  event_time TEXT NOT NULL,
  ticket_name TEXT NOT NULL,
  unit_amount INTEGER NOT NULL,
  capacity INTEGER NOT NULL,
  info TEXT NOT NULL,
  published INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE ticket_listings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE signups, outbox, orders, admissions, payment_events, applications, ticket_listings FROM anon, authenticated;

-- Back-office tables are created by the Node server on startup (office.mjs).
-- Public API roles must not read them.
