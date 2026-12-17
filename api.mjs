import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = fileURLToPath(new URL("./drizzle/", import.meta.url));

export function openDB(path) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec("PRAGMA busy_timeout = 5000");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations(id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  const applied = new Set(
    db
      .prepare("SELECT id FROM schema_migrations")
      .all()
      .map((row) => row.id),
  );
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations(id) VALUES(?)").run(file);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return db;
}

export function save(db, data) {
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  const email =
    typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  const tickets = data?.tickets === true;
  const updates = data?.updates === true;
  if (
    !name ||
    name.length > 90 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !(tickets || updates)
  )
    return false;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO signups(email,name,tickets,updates,tickets_consent_at,updates_consent_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(email) DO UPDATE SET
       tickets=max(signups.tickets, excluded.tickets),
       updates=max(signups.updates, excluded.updates),
       tickets_consent_at=CASE
         WHEN signups.tickets = 1 THEN signups.tickets_consent_at
         ELSE excluded.tickets_consent_at
       END,
       updates_consent_at=CASE
         WHEN signups.updates = 1 THEN signups.updates_consent_at
         ELSE excluded.updates_consent_at
       END,
       tickets_suppressed_at=CASE
         WHEN excluded.tickets = 1 THEN NULL
         ELSE signups.tickets_suppressed_at
       END,
       updates_suppressed_at=CASE
         WHEN excluded.updates = 1 THEN NULL
         ELSE signups.updates_suppressed_at
       END`,
  ).run(email, name, +tickets, +updates, tickets ? now : null, updates ? now : null);
  return true;
}
