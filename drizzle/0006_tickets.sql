CREATE TABLE ticket_listings (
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
