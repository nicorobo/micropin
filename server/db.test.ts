import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "./db";

test("migrates a fresh database and reopens it with WAL and foreign keys enabled", () => {
  const directory = mkdtempSync(join(tmpdir(), "micropin-db-"));
  try {
    const path = join(directory, "micropin.sqlite");
    openDatabase(path).close();
    const db = openDatabase(path);
    try {
      expect(db.query("PRAGMA journal_mode").get()).toEqual({
        journal_mode: "wal",
      });
      expect(db.query("PRAGMA foreign_keys").get()).toEqual({
        foreign_keys: 1,
      });
      expect(db.query("SELECT name FROM schema_migrations").all()).toEqual([
        { name: "001_initial.sql" },
        { name: "002_retired_save_keys.sql" },
      ]);
    } finally {
      db.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
