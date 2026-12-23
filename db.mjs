import pg from "pg";

pg.types.setTypeParser(20, (value) => Number(value));

function wrapSqlite(db) {
  return {
    kind: "sqlite",
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        get: async (...args) => statement.get(...args),
        all: async (...args) => statement.all(...args),
        run: async (...args) => statement.run(...args),
      };
    },
    exec: async (sql) => {
      db.exec(sql);
    },
    close: async () => {
      db.close();
    },
  };
}

function toPostgres(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`).replaceAll("BEGIN IMMEDIATE", "BEGIN");
}

export function wrapPostgres(client) {
  let gate = Promise.resolve();
  const tx = { active: false, release: null };

  async function run(fn) {
    if (tx.active) return fn();
    const previous = gate;
    let release;
    gate = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      if (!tx.active) release();
      else tx.release = release;
    }
  }

  return {
    kind: "postgres",
    prepare(sql) {
      const text = toPostgres(sql);
      return {
        get: (...args) => run(async () => (await client.query(text, args)).rows[0]),
        all: (...args) => run(async () => (await client.query(text, args)).rows),
        run: (...args) =>
          run(async () => {
            const result = await client.query(text, args);
            return { changes: result.rowCount };
          }),
      };
    },
    exec: async (sql) => {
      const text = toPostgres(sql);
      if (text === "BEGIN") {
        await run(async () => {
          await client.query(text);
          tx.active = true;
        });
        return;
      }
      if (text === "COMMIT" || text === "ROLLBACK") {
        try {
          await client.query(text);
        } finally {
          tx.active = false;
          tx.release?.();
          tx.release = null;
        }
        return;
      }
      await run(() => client.query(text));
    },
    close: async () => {
      await client.end();
    },
  };
}

export async function openPostgres(connectionString) {
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 8000,
  });
  await client.connect();
  client.on("error", (error) => {
    console.error("Database connection error", error.code || error.message);
  });
  const db = wrapPostgres(client);
  const ready = await client.query(`
    SELECT
      to_regclass('public.signups') AS signups,
      to_regclass('public.applications') AS applications,
      to_regclass('public.ticket_listings') AS ticket_listings,
      to_regclass('public.summits') AS summits
  `);
  const row = ready.rows[0] || {};
  if (row.signups && row.applications && row.ticket_listings && row.summits) {
    db.officeReady = true;
    return db;
  }
  const transactionPool = /:6543\b/.test(connectionString);
  if (transactionPool) {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(872314)");
    try {
      await preparePostgres(client, db);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
    return db;
  }
  await client.query("SELECT pg_advisory_lock(872314)");
  try {
    await preparePostgres(client, db);
  } finally {
    await client.query("SELECT pg_advisory_unlock(872314)");
  }
  return db;
}

async function preparePostgres(client, db) {
  await client.query("ALTER TABLE applications ADD COLUMN IF NOT EXISTS instagram_url TEXT");
  await client.query(`CREATE TABLE IF NOT EXISTS ticket_listings (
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
  )`);
  await client.query("ALTER TABLE ticket_listings ENABLE ROW LEVEL SECURITY");
  await client.query("REVOKE ALL ON TABLE ticket_listings FROM anon, authenticated");
  const { ensureOffice } = await import("./office.mjs");
  await ensureOffice(db);
  for (const table of [
    "summits",
    "admin_users",
    "admin_sessions",
    "admin_challenges",
    "audit_log",
    "page_views",
    "expenses",
    "sponsors",
    "vendors",
    "promo_codes",
    "speakers",
    "staff_assignments",
    "checklist_items",
    "content_blocks",
    "application_notes",
    "contact_tags",
    "performance_slots",
  ]) {
    await client.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    await client.query(`REVOKE ALL ON TABLE ${table} FROM anon, authenticated`);
  }
}

export { wrapSqlite };
