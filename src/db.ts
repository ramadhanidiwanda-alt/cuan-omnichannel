import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const OUTBOX = `CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('stock', 'price', 'ship', 'label', 'message')),
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  product_id TEXT,
  variant_id TEXT,
  order_id TEXT,
  sku_id INTEGER REFERENCES skus(id),
  -- Only for a chat reply: where it goes, until when it may be sent, and which message it became in the shop.
  conversation_id TEXT,
  expires_at TEXT,
  message_id TEXT,
  payload TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'unknown', 'superseded')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  change_id TEXT,
  error_code TEXT,
  error_note TEXT,
  check_result TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shops (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  capabilities TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id)
);
CREATE TABLE IF NOT EXISTS sync_state (
  scope TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('idle', 'running', 'ok', 'failed')),
  last_run_at TEXT,
  last_ok_at TEXT,
  error_code TEXT
);
-- Orders the shop listed but did not give. tries counts failed reads; skipped = '1' once the catch-up went on without the
-- order, and it is then tried again in every run. source_updated_at is the state the shop listed: only a read that is at least
-- that new settles the row.
CREATE TABLE IF NOT EXISTS unread_orders (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  tries INTEGER NOT NULL,
  skipped TEXT NOT NULL DEFAULT '0',
  error_code TEXT NOT NULL,
  source_updated_at TEXT,
  failing_since TEXT NOT NULL,
  tried_at TEXT NOT NULL,
  listed_at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, order_id)
);
CREATE TABLE IF NOT EXISTS skus (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  buffer INTEGER NOT NULL CHECK (buffer >= 0),
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mappings (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  sku_id INTEGER NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, product_id, variant_id)
);
CREATE INDEX IF NOT EXISTS mappings_sku ON mappings (sku_id);
CREATE TABLE IF NOT EXISTS variants (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  variant_name TEXT,
  sku TEXT,
  price_amount TEXT,
  price_currency TEXT,
  stock_quantity INTEGER,
  refreshed_at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, product_id, variant_id)
);
CREATE TABLE IF NOT EXISTS orders (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  platform_status TEXT,
  source_updated_at TEXT,
  created_at TEXT,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, order_id)
);
CREATE TABLE IF NOT EXISTS order_lines (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  line_no INTEGER NOT NULL,
  product_id TEXT,
  variant_id TEXT,
  sku TEXT,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  PRIMARY KEY (platform, shop_id, order_id, line_no)
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('baseline', 'sale', 'restore')),
  seq INTEGER NOT NULL,
  sku_id INTEGER REFERENCES skus(id),
  quantity INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (platform, shop_id, order_id, item_key, kind, seq)
);
CREATE INDEX IF NOT EXISTS stock_movements_sku ON stock_movements (sku_id, id);
-- Stock set by the seller. after_movement is the newest stock_movements id at that moment, which puts both in one order.
CREATE TABLE IF NOT EXISTS stock_edits (
  id INTEGER PRIMARY KEY,
  sku_id INTEGER NOT NULL REFERENCES skus(id),
  kind TEXT NOT NULL CHECK (kind IN ('created', 'edited')),
  from_quantity INTEGER NOT NULL,
  to_quantity INTEGER NOT NULL,
  after_movement INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stock_edits_sku ON stock_edits (sku_id, id);
${OUTBOX}CREATE INDEX IF NOT EXISTS outbox_due ON outbox (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS outbox_target ON outbox (kind, platform, shop_id, product_id, variant_id, status);
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,
  outcome TEXT NOT NULL
);
-- When an order was first seen in each status. Filled from the moment this version runs; never guessed for the past.
CREATE TABLE IF NOT EXISTS order_status_events (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, order_id, status)
);
-- Cost price of one piece, valid from a WIB date (YYYY-MM-DD) until the next row of the same SKU.
CREATE TABLE IF NOT EXISTS sku_costs (
  id INTEGER PRIMARY KEY,
  sku_id INTEGER NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount >= 0),
  valid_from TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (sku_id, valid_from)
);
-- Costs written down by the seller, in rupiah, on a WIB date. No shop: a cost of the whole business.
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('ads', 'packaging', 'salary', 'rent', 'shipping', 'other')),
  amount REAL NOT NULL CHECK (amount > 0),
  note TEXT,
  platform TEXT,
  shop_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS expenses_date ON expenses (date);
-- The seller's own estimate of platform fees, used only for orders without a row in order_finance.
CREATE TABLE IF NOT EXISTS fee_rates (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  percent REAL NOT NULL CHECK (percent >= 0 AND percent <= 100),
  PRIMARY KEY (platform, shop_id)
);
-- What the platform itself says about the money of one order.
CREATE TABLE IF NOT EXISTS order_finance (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('settled', 'unsettled')),
  settled_at TEXT,
  currency TEXT NOT NULL,
  net_amount TEXT NOT NULL,
  refund_amount TEXT,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, order_id)
);
-- Amounts are costs to the seller: positive lowers the net amount, negative is a rebate.
CREATE TABLE IF NOT EXISTS order_fees (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, order_id, type)
);
CREATE TABLE IF NOT EXISTS payouts (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  payout_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('paid', 'processing', 'failed')),
  amount TEXT NOT NULL,
  currency TEXT NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (platform, shop_id, payout_id)
);
CREATE TABLE IF NOT EXISTS returns (
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  return_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'closed')),
  platform_status TEXT NOT NULL,
  reason TEXT,
  refund_amount TEXT,
  currency TEXT,
  created_at TEXT,
  updated_at TEXT,
  PRIMARY KEY (platform, shop_id, return_id)
);
-- One row per product of an order that came through an affiliate. Read again per range, so the rows of a range are replaced as a whole.
CREATE TABLE IF NOT EXISTS affiliate_orders (
  id INTEGER PRIMARY KEY,
  platform TEXT NOT NULL,
  shop_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  name TEXT,
  quantity INTEGER NOT NULL,
  creator TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'cancelled')),
  sales_amount TEXT,
  commission_amount TEXT,
  currency TEXT,
  commission_state TEXT NOT NULL CHECK (commission_state IN ('estimated', 'final')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS affiliate_orders_created ON affiliate_orders (platform, shop_id, created_at);
CREATE INDEX IF NOT EXISTS orders_created ON orders (created_at);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('info', 'ok', 'warn', 'error')),
  message TEXT NOT NULL
);
`;

/** Columns added after the first release. A database made before them gets them at startup. */
const ADDED_COLUMNS: Array<[table: string, column: string]> = [
  // The moment a stock number from a file or a shop was true. Orders made before it are already taken off that number.
  ['skus', 'counted_at'],
  // The shop variant that number was read from, as variantRef() writes it. null: the number covers the orders of every shop.
  ['skus', 'counted_from'],
  ['shops', 'label'],
  ['orders', 'ship_by'],
  ['orders', 'total_amount'],
  ['orders', 'total_currency'],
  ['orders', 'carrier'],
  ['orders', 'tracking_number'],
  ['orders', 'paid_at'],
  ['orders', 'payment_method'],
  // '1' when the platform says cash on delivery, '0' when it says not, null when it does not tell.
  ['orders', 'cod'],
  // '2' once the order was stored with item prices and payment data; older rows are read again by the history load.
  ['orders', 'detail'],
  ['order_lines', 'price_amount'],
  ['order_lines', 'price_currency'],
];

export type Db = DatabaseSync;

function addMissingColumns(db: Db): void {
  for (const [table, column] of ADDED_COLUMNS) {
    const present = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column);
    if (!present) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }
}

/** SQLite cannot change a CHECK, so a queue from before chat replies is copied into a table that allows them. */
function allowMessagesInOutbox(db: Db): void {
  const made = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'outbox'").get() as { sql: string }).sql;
  if (made.includes("'message'")) return;
  const columns = (db.prepare('PRAGMA table_info(outbox)').all() as Array<{ name: string }>).map((c) => c.name).join(', ');
  transaction(db, () => {
    db.exec('ALTER TABLE outbox RENAME TO outbox_before_chat');
    db.exec(OUTBOX);
    db.exec(`INSERT INTO outbox (${columns}) SELECT ${columns} FROM outbox_before_chat; DROP TABLE outbox_before_chat;`);
  });
}

/** Opens (and creates) the SQLite database. Pass ':memory:' in tests. */
export function openDatabase(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  allowMessagesInOutbox(db);
  // The indexes of a rebuilt table went away with the old one.
  db.exec(SCHEMA);
  addMissingColumns(db);
  return db;
}

/** Runs fn inside BEGIN IMMEDIATE ... COMMIT. fn must be synchronous. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

type Param = string | number | bigint | null;

/** All rows for a query, typed by the caller. */
export function all<T>(db: Db, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

/** One row or undefined. */
export function one<T>(db: Db, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

/** Runs a statement and returns the number of changed rows. */
export function run(db: Db, sql: string, ...params: Param[]): number {
  return Number(db.prepare(sql).run(...params).changes);
}

export function getSetting(db: Db, key: string): string | null {
  return one<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
}

export function setSetting(db: Db, key: string, value: string): void {
  run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
}
