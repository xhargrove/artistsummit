import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { wrapSqlite } from "./db.mjs";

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
  return wrapSqlite(db);
}

export async function save(db, data) {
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
  await db.prepare(
    `INSERT INTO signups(email,name,tickets,updates,tickets_consent_at,updates_consent_at)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(email) DO UPDATE SET
       tickets=CASE WHEN signups.tickets > excluded.tickets THEN signups.tickets ELSE excluded.tickets END,
       updates=CASE WHEN signups.updates > excluded.updates THEN signups.updates ELSE excluded.updates END,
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

function httpsUrl(value, required) {
  if (value == null || value === "") return required ? null : "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return required ? null : "";
  if (trimmed.length > 500) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function instagramUrl(value) {
  if (value == null || value === "") return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length > 200) return null;
  const handle = trimmed.replace(/^@/, "");
  if (/^[A-Za-z0-9._]{1,30}$/.test(handle)) return `https://www.instagram.com/${handle}/`;
  try {
    const url = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\./, "");
    const name = url.pathname.split("/").filter(Boolean)[0] || "";
    if (url.protocol !== "https:" || host !== "instagram.com" || !/^[A-Za-z0-9._]{1,30}$/.test(name)) {
      return null;
    }
    return `https://www.instagram.com/${name}/`;
  } catch {
    return null;
  }
}

export async function saveApplication(db, data) {
  const stageName = typeof data?.stageName === "string" ? data.stageName.trim() : "";
  const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  const role = data?.role === "dj" || data?.role === "artist" ? data.role : "";
  const city = typeof data?.city === "string" ? data.city.trim() : "";
  const streamingUrl = httpsUrl(data?.streamingUrl, true);
  const epkUrl = httpsUrl(data?.epkUrl, false);
  const instagram = instagramUrl(data?.instagram);
  if (
    !stageName ||
    stageName.length > 90 ||
    !role ||
    !city ||
    city.length > 80 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !streamingUrl ||
    epkUrl == null ||
    instagram == null ||
    data?.consent !== true
  )
    return false;
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO applications(email,stage_name,role,city,streaming_url,epk_url,instagram_url,status,consent_at,updated_at)
     VALUES(?,?,?,?,?,?,?,'received',?,?)
     ON CONFLICT(email) DO UPDATE SET
       stage_name=excluded.stage_name,
       role=excluded.role,
       city=excluded.city,
       streaming_url=excluded.streaming_url,
       epk_url=excluded.epk_url,
       instagram_url=excluded.instagram_url,
       consent_at=excluded.consent_at,
       updated_at=excluded.updated_at`,
  ).run(email, stageName, role, city, streamingUrl, epkUrl || null, instagram || null, now, now);
  return true;
}
