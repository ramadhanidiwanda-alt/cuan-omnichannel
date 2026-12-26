import type { Platform } from '../cuan/types.ts';

/**
 * Scalev has states the API can only call "other". A draft or pending order is not confirmed by anyone yet, rts came back to
 * the sender, and closed says nothing about money or goods.
 */
const UNCONFIRMED = ['draft', 'pending'];
const ENDED = ['rts', 'closed'];

export interface OrderState { platform: Platform; status: string; platform_status: string | null }

/**
 * What an order does to the master stock: it takes its items, gives them back, or leaves the stock as it is. Goods that
 * came back are counted by the seller, who knows whether they can be sold again.
 */
export function stockEffect(o: OrderState): 'take' | 'release' | 'keep' {
  if (o.status === 'cancelled') return 'release';
  const state = o.platform === 'scalev' ? o.platform_status?.toLowerCase() ?? '' : '';
  return UNCONFIRMED.includes(state) ? 'release' : ENDED.includes(state) ? 'keep' : 'take';
}

const list = (values: string[]) => values.map((v) => `'${v}'`).join(', ');
const scalev = (alias: string, states: string[]) => `(${alias}.platform = 'scalev' AND lower(COALESCE(${alias}.platform_status, '')) IN (${list(states)}))`;

/** SQL: the order waits for the buyer, so it may never become a real one. */
export const waitingSql = (alias: string): string => `(${alias}.status = 'unpaid' OR ${scalev(alias, UNCONFIRMED)})`;

/** SQL: the order is not a sale. A closed Scalev order is one only when it was paid. */
export const notSoldSql = (alias: string): string =>
  `(${alias}.status = 'cancelled' OR ${waitingSql(alias)} OR ${scalev(alias, ['rts'])} OR (${scalev(alias, ['closed'])} AND ${alias}.paid_at IS NULL))`;
