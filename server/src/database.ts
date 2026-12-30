import BetterSqlite3 from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type Database = BetterSqlite3.Database;

export function openDatabase(databasePath = process.env.DATABASE_PATH ?? "data/portfolio-compass.sqlite"): Database {
  if (databasePath === ":memory:") {
    const database = new BetterSqlite3(":memory:");
    database.pragma("foreign_keys = ON");
    createSchema(database);
    return database;
  }

  const absolutePath = resolve(databasePath);
  mkdirSync(dirname(absolutePath), { recursive: true });

  const database = new BetterSqlite3(absolutePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  createSchema(database);
  return database;
}

function createSchema(database: Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS snapshot (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_start TEXT NOT NULL,
      report_end TEXT NOT NULL,
      report_date TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      opening_value TEXT NOT NULL,
      period_change TEXT NOT NULL,
      closing_value TEXT NOT NULL,
      funding_value TEXT NOT NULL,
      spot_margin_value TEXT NOT NULL,
      futures_value TEXT NOT NULL,
      options_value TEXT NOT NULL,
      earn_value TEXT NOT NULL,
      stock_value TEXT NOT NULL,
      alpha_value TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      UNIQUE(report_start, report_end)
    );

    CREATE TABLE IF NOT EXISTS holding (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      symbol TEXT NOT NULL,
      wallet TEXT NOT NULL DEFAULT 'Unknown',
      quantity TEXT NOT NULL,
      quantity_change TEXT NOT NULL,
      beginning_usd_value TEXT NOT NULL,
      period_usd_change TEXT NOT NULL,
      FOREIGN KEY(snapshot_id) REFERENCES snapshot(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS fee (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      asset TEXT,
      amount TEXT,
      currency TEXT,
      source TEXT,
      FOREIGN KEY(snapshot_id) REFERENCES snapshot(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS "transaction" (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      kind TEXT,
      asset TEXT,
      amount TEXT,
      occurred_at TEXT,
      source TEXT,
      FOREIGN KEY(snapshot_id) REFERENCES snapshot(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS import_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      normalized_hash TEXT NOT NULL,
      result TEXT NOT NULL,
      bad_rows TEXT NOT NULL DEFAULT '[]',
      imported_at TEXT NOT NULL,
      FOREIGN KEY(snapshot_id) REFERENCES snapshot(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_snapshot_period
      ON snapshot(report_start, report_end);
    CREATE INDEX IF NOT EXISTS idx_holding_snapshot
      ON holding(snapshot_id);

    CREATE TABLE IF NOT EXISTS asset (
      symbol TEXT PRIMARY KEY,
      name TEXT,
      coingecko_id TEXT,
      asset_group TEXT NOT NULL DEFAULT 'Other',
      mapping_status TEXT NOT NULL DEFAULT 'unknown',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS price (
      coingecko_id TEXT PRIMARY KEY,
      usd_price TEXT,
      usd_market_cap TEXT,
      usd_24h_volume TEXT,
      usd_change_24h TEXT,
      usd_change_7d TEXT,
      usd_change_30d TEXT,
      fetched_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      input_payload TEXT NOT NULL,
      model TEXT NOT NULL,
      output_payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(snapshot_id) REFERENCES snapshot(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS decision (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot_id INTEGER NOT NULL,
      review_id INTEGER,
      decision TEXT NOT NULL,
      rationale TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(snapshot_id) REFERENCES snapshot(id) ON DELETE CASCADE,
      FOREIGN KEY(review_id) REFERENCES review(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_review_snapshot
      ON review(snapshot_id);
    CREATE INDEX IF NOT EXISTS idx_decision_snapshot
      ON decision(snapshot_id);
  `);

  const holdingColumns = database
    .prepare("PRAGMA table_info(holding)")
    .all() as Array<{ name: string }>;
  if (!holdingColumns.some((column) => column.name === "wallet")) {
    database.exec(
      "ALTER TABLE holding ADD COLUMN wallet TEXT NOT NULL DEFAULT 'Unknown'",
    );
  }
}
