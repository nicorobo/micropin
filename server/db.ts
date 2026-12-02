import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const migrations = new URL("./migrations/", import.meta.url);

export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  try {
    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA busy_timeout = 5000");
    db.run("PRAGMA journal_mode = WAL");
    db.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY NOT NULL)",
    );
    const applied = db.query<{ name: string }, []>(
      "SELECT name FROM schema_migrations",
    );
    db.transaction(() => {
      const names = new Set(applied.all().map(({ name }) => name));
      for (const name of readdirSync(migrations).sort()) {
        if (!/^\d+_.+\.sql$/.test(name) || names.has(name)) continue;
        db.exec(readFileSync(new URL(name, migrations), "utf8"));
        db.run("INSERT INTO schema_migrations (name) VALUES (?)", [name]);
      }
    }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
