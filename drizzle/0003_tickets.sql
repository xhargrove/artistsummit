CREATE TABLE orders (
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
CREATE TABLE admissions (
  code TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  issued_at TEXT NOT NULL
);
CREATE TABLE payment_events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  order_id TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX orders_pass_status ON orders(pass_id, status);
