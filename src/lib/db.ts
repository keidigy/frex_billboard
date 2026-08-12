import fs from "node:fs";
import path from "node:path";
import { createClient, type Client, type InArgs, type ResultSet } from "@libsql/client";
import { knownStockSplits } from "@/lib/corporate-actions";

type TransactionMode = "write" | "read" | "deferred";

export type SqlStatement = {
  sql: string;
  args?: InArgs;
};

let client: Client | null = null;
let schemaReady: Promise<void> | null = null;

function getLocalDbPath() {
  return process.env.FREX_DB_PATH ?? path.join(process.cwd(), ".db", "frex-billboard.sqlite");
}

function getClient() {
  if (client) return client;

  const tursoUrl = process.env.TURSO_DATABASE_URL;
  if (tursoUrl) {
    if (!process.env.TURSO_AUTH_TOKEN && !tursoUrl.startsWith("file:")) {
      throw new Error("Turso 원격 DB를 사용하려면 TURSO_AUTH_TOKEN이 필요합니다.");
    }
    client = createClient({
      url: tursoUrl,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
    return client;
  }

  if (process.env.VERCEL) {
    throw new Error("Vercel 배포 환경에서는 TURSO_DATABASE_URL/TURSO_AUTH_TOKEN이 필요합니다.");
  }

  const dbPath = getLocalDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  client = createClient({ url: `file:${dbPath}` });
  return client;
}

const schemaStatements = [
  "PRAGMA foreign_keys = ON",
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    real_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
    approval_status TEXT NOT NULL CHECK (approval_status IN ('pending', 'approved', 'rejected')),
    active_status TEXT NOT NULL CHECK (active_status IN ('active', 'deactivated')),
    invite_code_used TEXT,
    signup_ip_hash TEXT,
    latest_login_ip TEXT,
    duplicate_ip_flag INTEGER NOT NULL DEFAULT 0,
    password_reset_required INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS invite_codes (
    code TEXT PRIMARY KEY,
    issuer_id TEXT NOT NULL,
    used_by_user_id TEXT,
    issued_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'used', 'expired', 'revoked')),
    FOREIGN KEY (issuer_id) REFERENCES users(id),
    FOREIGN KEY (used_by_user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS leagues (
    id TEXT PRIMARY KEY,
    season_number INTEGER NOT NULL,
    league_type TEXT NOT NULL CHECK (league_type IN ('S', 'M', 'L')),
    episode INTEGER NOT NULL,
    name TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    registration_opens_at TEXT NOT NULL,
    early_confirm_opens_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (season_number, league_type, episode)
  )`,
  `CREATE TABLE IF NOT EXISTS league_entries (
    id TEXT PRIMARY KEY,
    league_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    stock_name TEXT NOT NULL,
    symbol TEXT NOT NULL,
    market TEXT NOT NULL,
    reason TEXT,
    start_price REAL NOT NULL,
    currency TEXT NOT NULL CHECK (currency IN ('KRW', 'USD')),
    end_price REAL,
    early_confirm_price REAL,
    ranking_price REAL,
    current_price REAL,
    provider TEXT,
    last_price_at TEXT,
    start_price_finalized_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ended_at TEXT,
    early_confirmed_at TEXT,
    early_confirmed INTEGER NOT NULL DEFAULT 0,
    manual_price_required INTEGER NOT NULL DEFAULT 0,
    disqualified INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (league_id) REFERENCES leagues(id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    UNIQUE (league_id, user_id),
    UNIQUE (league_id, symbol)
  )`,
  `CREATE TABLE IF NOT EXISTS price_snapshots (
    id TEXT PRIMARY KEY,
    league_entry_id TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    price REAL NOT NULL,
    provider TEXT NOT NULL,
    FOREIGN KEY (league_entry_id) REFERENCES league_entries(id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id TEXT NOT NULL,
    action_type TEXT NOT NULL,
    target_table TEXT NOT NULL,
    target_key TEXT NOT NULL,
    before_value TEXT,
    after_value TEXT,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS debug_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS data_migrations (
    id TEXT PRIMARY KEY,
    details TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`,
];

async function ensureUserColumns() {
  const result = await getClient().execute("PRAGMA table_info(users)");
  const columnNames = new Set(result.rows.map((row) => String(row.name)));
  if (!columnNames.has("password_reset_required")) {
    await getClient().execute("ALTER TABLE users ADD COLUMN password_reset_required INTEGER NOT NULL DEFAULT 0");
  }
}

async function ensureLeagueEntryColumns() {
  const result = await getClient().execute("PRAGMA table_info(league_entries)");
  const columnNames = new Set(result.rows.map((row) => String(row.name)));
  if (columnNames.has("start_price_finalized_at")) return;

  await getClient().execute("ALTER TABLE league_entries ADD COLUMN start_price_finalized_at TEXT");

  // Existing leagues already have their registered start prices. Only future leagues
  // should wait for the first scheduled start-price capture.
  await getClient().execute({
    sql: `UPDATE league_entries
          SET start_price_finalized_at = (
            SELECT leagues.starts_at
            FROM leagues
            WHERE leagues.id = league_entries.league_id
          )
          WHERE start_price_finalized_at IS NULL
            AND EXISTS (
              SELECT 1
              FROM leagues
              WHERE leagues.id = league_entries.league_id
                AND leagues.starts_at <= ?
            )`,
    args: [nowIso()],
  });
}

async function applyKnownStockSplitMigrations() {
  const database = getClient();

  for (const action of knownStockSplits) {
    const migration = await database.execute({
      sql: "SELECT id FROM data_migrations WHERE id = ? LIMIT 1",
      args: [action.id],
    });
    if (migration.rows.length > 0) continue;

    const details = JSON.stringify({
      type: "stock_split",
      symbol: action.symbol,
      market: action.market,
      effectiveAt: action.effectiveAt,
      priceMultiplier: action.priceMultiplier,
      sourceUrl: action.sourceUrl,
    });

    await database.batch(
      [
        {
          sql: `UPDATE price_snapshots
                SET price = price * ?
                WHERE captured_at < ?
                  AND league_entry_id IN (
                    SELECT league_entries.id
                    FROM league_entries
                    JOIN leagues ON leagues.id = league_entries.league_id
                    WHERE league_entries.market = ?
                      AND UPPER(league_entries.symbol) = ?
                      AND leagues.starts_at < ?
                  )
                  AND NOT EXISTS (SELECT 1 FROM data_migrations WHERE id = ?)`,
          args: [action.priceMultiplier, action.effectiveAt, action.market, action.symbol, action.effectiveAt, action.id],
        },
        {
          sql: `UPDATE league_entries
                SET start_price = start_price * ?,
                    current_price = CASE
                      WHEN current_price IS NOT NULL AND (last_price_at IS NULL OR last_price_at < ?)
                        THEN current_price * ?
                      ELSE current_price
                    END,
                    early_confirm_price = CASE
                      WHEN early_confirm_price IS NOT NULL AND early_confirmed_at < ?
                        THEN early_confirm_price * ?
                      ELSE early_confirm_price
                    END,
                    end_price = CASE
                      WHEN end_price IS NOT NULL AND ended_at < ?
                        THEN end_price * ?
                      ELSE end_price
                    END,
                    ranking_price = CASE
                      WHEN ranking_price IS NOT NULL
                        AND ((early_confirmed_at IS NOT NULL AND early_confirmed_at < ?)
                          OR (ended_at IS NOT NULL AND ended_at < ?))
                        THEN ranking_price * ?
                      ELSE ranking_price
                    END,
                    updated_at = ?
                WHERE market = ?
                  AND UPPER(symbol) = ?
                  AND league_id IN (SELECT id FROM leagues WHERE starts_at < ?)
                  AND NOT EXISTS (SELECT 1 FROM data_migrations WHERE id = ?)`,
          args: [
            action.priceMultiplier,
            action.effectiveAt,
            action.priceMultiplier,
            action.effectiveAt,
            action.priceMultiplier,
            action.effectiveAt,
            action.priceMultiplier,
            action.effectiveAt,
            action.effectiveAt,
            action.priceMultiplier,
            nowIso(),
            action.market,
            action.symbol,
            action.effectiveAt,
            action.id,
          ],
        },
        {
          sql: `INSERT INTO data_migrations (id, details, applied_at)
                SELECT ?, ?, ?
                WHERE NOT EXISTS (SELECT 1 FROM data_migrations WHERE id = ?)`,
          args: [action.id, details, nowIso(), action.id],
        },
      ],
      "write"
    );
  }
}

async function ensureSchema() {
  if (!schemaReady) {
    schemaReady = getClient().batch(
      schemaStatements.map((sql) => ({ sql })),
      "write"
    ).then(async () => {
      await ensureUserColumns();
      await ensureLeagueEntryColumns();
      await applyKnownStockSplitMigrations();
    });
  }
  await schemaReady;
}

export async function dbRun(sql: string, args: InArgs = []) {
  await ensureSchema();
  return getClient().execute({ sql, args });
}

export async function dbGet<T>(sql: string, args: InArgs = []) {
  const result = await dbRun(sql, args);
  return result.rows[0] as T | undefined;
}

export async function dbAll<T>(sql: string, args: InArgs = []) {
  const result = await dbRun(sql, args);
  return result.rows as T[];
}

export async function dbBatch(statements: SqlStatement[], mode: TransactionMode = "write") {
  if (statements.length === 0) return [] as ResultSet[];
  await ensureSchema();
  return getClient().batch(
    statements.map((statement) => ({
      sql: statement.sql,
      args: statement.args ?? [],
    })),
    mode
  );
}

export async function countUsers() {
  const row = await dbGet<{ count: number | bigint }>("SELECT COUNT(*) AS count FROM users");
  return { count: Number(row?.count ?? 0) };
}

export function nowIso() {
  return new Date().toISOString();
}
