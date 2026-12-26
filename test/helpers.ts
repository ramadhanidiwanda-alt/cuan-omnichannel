import { openDatabase, one, type Db } from '../src/db.ts';
import type { CuanApi } from '../src/cuan/api.ts';
import { DemoApi } from '../src/cuan/demo.ts';
import type { Ctx } from '../src/domain/context.ts';
import { connectShops, syncOrders, syncProducts } from '../src/domain/sync.ts';
import { createSku } from '../src/domain/stock.ts';

export const START = Date.parse('2026-12-24T03:00:00Z');

export interface Harness {
  ctx: Ctx;
  db: Db;
  demo: DemoApi;
  api: CuanApi;
  /** Moves the fake clock forward. */
  advance(ms: number): void;
}

/** A fresh in-memory database, a demo API and a controllable clock. */
export function harness(options: { api?: (demo: DemoApi) => CuanApi; webhookUrl?: string | null } = {}): Harness {
  let now = START;
  const clock = () => new Date(now);
  const demo = new DemoApi({ now: clock });
  const api = options.api ? options.api(demo) : demo;
  const db = openDatabase(':memory:');
  const ctx: Ctx = {
    db, api, clock, demo: true,
    webhookUrl: options.webhookUrl === undefined ? 'https://shop.example.test/webhooks/cuan' : options.webhookUrl,
    busy: new Set(), dispatching: null,
  };
  return { ctx, db, demo, api, advance: (ms) => { now += ms; } };
}

/** Connects the demo shops and records existing orders as the baseline, as a first connection does. */
export async function connectAndBaseline(h: Harness): Promise<void> {
  await connectShops(h.ctx);
  const shops = h.db.prepare("SELECT platform, shop_id FROM shops WHERE capabilities LIKE '%orders%'").all() as Array<{ platform: string; shop_id: string }>;
  for (const shop of shops) {
    await syncOrders(h.ctx, shop.platform as 'shopee', shop.shop_id);
  }
  await syncAllProducts(h);
}

/** Loads product variants of every connected shop, as the product refresh does. */
export async function syncAllProducts(h: Harness): Promise<void> {
  const shops = h.db.prepare("SELECT platform, shop_id FROM shops WHERE capabilities LIKE '%products%'").all() as Array<{ platform: string; shop_id: string }>;
  for (const shop of shops) await syncProducts(h.ctx, shop.platform as 'shopee', shop.shop_id);
}

export function addSku(h: Harness, sku: string, quantity: number, buffer = 0): number {
  const result = createSku(h.ctx, { sku, name: `Produk ${sku}`, quantity, buffer });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

export function skuQuantity(db: Db, sku: string): number {
  return one<{ quantity: number }>(db, 'SELECT quantity FROM skus WHERE sku = ?', sku)?.quantity ?? Number.NaN;
}

export function countRows(db: Db, sql: string, ...params: Array<string | number>): number {
  return (one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM (${sql})`, ...params))?.n ?? 0;
}
