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
  return {
    kind: "postgres",
    prepare(sql) {
      const text = toPostgres(sql);
      return {
        get: async (...args) => (await client.query(text, args)).rows[0],
        all: async (...args) => (await client.query(text, args)).rows,
        run: async (...args) => {
          const result = await client.query(text, args);
          return { changes: result.rowCount };
        },
      };
    },
    exec: async (sql) => {
      await client.query(toPostgres(sql));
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
  });
  await client.connect();
  return wrapPostgres(client);
}

export { wrapSqlite };
