# AGENTS.md — guide for AI agents customising cuan-omnichannel

This project is a small, self-hosted dashboard for one seller. Read this before you change anything.

## Ground rules

1. **Only use the public API contract.** The endpoints are in `src/cuan/api.ts` (`CuanApi`). Do not add calls outside that list, and do not invent endpoints. If a feature needs a missing endpoint, stop and report it.
2. **Stock moves only through the ledger.** Change master stock only through `reconcileOrderStock` (in `src/domain/stock.ts`), `createSku`, `insertSku` (new SKUs only, used by the import and `pairFromShop`) and `updateSku`. Every sale or restore must be a `stock_movements` row guarded by the unique key `(platform, shop_id, order_id, item_key, kind, seq)`, and every stock number set by the seller is a `stock_edits` row. Never write `skus.quantity` from anywhere else. An imported stock number holds from `skus.counted_at`: an order made before that moment starts from a `baseline` row per item with what the number already lacks, so only later changes of it move stock, and an older change that is heard of later gets a `baseline` row with the difference (it may be negative). The same holds for a number read from a shop (`pairFromShop`, which takes the stock and its read time from `variants`), but only for the orders of the variant in `skus.counted_from`. An import never changes the stock of a SKU that exists.
3. **Writes go through the outbox.** Every call that changes a shop goes through `src/domain/outbox.ts`: one row, one stable `Idempotency-Key` (`omni-<uuid>`), kept for every automatic retry of that row (a seller's explicit retry of a failed row gets a new key, because the API replays the answer of a used one). One order may have only one unsettled shipment (`openOrderAction`), and one conversation only one unsettled reply (`openMessage`); a reply is sent within 30 minutes after the seller wrote or retried it, or not at all, and a newer reply closes older failed ones. Retry only when `retrySafe` is true or the status is 429 or 503. `EXECUTION_OUTCOME_UNKNOWN` and transport failures become `unknown`, and the queue must never re-send them. Only a read-back check (`checkUnknown`) may resolve them, and a resend is an explicit new change with a new key.
4. **Dry run is the default.** Nothing reaches a shop while `send_enabled` is off. Keep it that way for any new write.
5. **Orders are read per shop.** Never build a combined order list across platforms or shops. Master stock and SKU mapping may share a page. A report never shows or adds up Shopee data together with other platforms (Shopee's terms, 6.2(b)(iii)); `parseScope` refuses it, and the days-left estimate of the shared stock counts one side at a time (`stockShops`). Other platforms may be added up. "Semua toko" on the home and report pages therefore shows separate blocks (`sidesOf` in `web/src/lib/report-scope.ts`), each with its own request, heading, totals and charts; keep it that way for anything new on those pages.
6. **Webhooks only speed things up.** The handler re-reads the order from the API and applies it with `recordOrder`; the catch-up in `syncOrders` must still find any missed order without a webhook. Keep the cursor-after-success rule and the 14-day windows. An order that was listed but stays unreadable (`isShopWide` errors never count as that) may be skipped only by keeping it in `unread_orders`, which is shown to the seller and tried again in every run; only a read at least as new as the listed state settles it.
7. **Secrets stay server-side.** Never render `CUAN_API_KEY`, the webhook secret, or an `Authorization` header into a page, a log line, or the activity log. Log codes and counts, not payloads or buyer data.
8. **Labels and chats are never stored.** Stream label bytes; read conversations live. The text of a reply stays in its outbox row only until it is sent or dropped, and never goes into a summary or the activity log. The only chat data kept are the seller's own ready replies (`src/domain/chat.ts`, in `settings`), which only fill the reply box, and a count of waiting conversations in memory. That count reads one page per shop at most every two minutes; a count that could not be read is `null`, never 0.
9. **Keep the page policy strict.** The Content-Security-Policy allows scripts and styles from this server only. No `dangerouslySetInnerHTML`, inline scripts, `<style>` tags or files from other hosts.
10. **UI text is Indonesian, plain words.** Loading, empty, failed and uncertain states must stay visually distinct. A recorded, failed or uncertain change is never shown as sent. A text stays only when the seller could act wrongly or misread a number without it:
    - No description that repeats the title or explains how to click.
    - One warning once per page. Test mode is shown by the side menu, the phone header and the switch on Sinkronisasi, and buttons say "Catat"; do not repeat it in forms. A form does say so when saving changes the real shop.
    - How a figure is counted and why a rule exists go behind an (i): `InfoTip`, or `info` on `ChartCard`, `StatTile`, `PageHeader` and `CostSection`. Missing or uncertain data never goes there; it stays visible.
11. **Build the UI from what is there.** Use the shadcn/ui components in `web/src/components/ui` and the shared pieces in `web/src/components/shared` before making new ones. Add a component with `npx shadcn@latest add <name>` inside `web/`.
12. **No runtime dependencies.** The server uses only Node.js. Packages for the UI are `devDependencies`, because Vite bundles them.

## Map

| Path | Role |
|---|---|
| `src/config.ts` | Environment parsing; refuses to start without `APP_PASSWORD` outside demo |
| `src/db.ts` | SQLite schema and transaction helper (`node:sqlite`) |
| `src/backup.ts`, `src/restore.ts` | Daily database backup, and the command that puts one back |
| `src/cuan/` | API types, the HTTP client, and `DemoApi` (fictional shops, same interface) |
| `src/domain/stock.ts` | SKUs, mappings, the stock ledger |
| `src/domain/outbox.ts` | Persistent queue, retry rules, unknown-outcome checks |
| `src/domain/sync.ts` | Shop connection, webhook registration, order catch-up, product reads, webhook events |
| `src/domain/history.ts` | Load of older orders (90 days, resumable); never moves stock |
| `src/domain/finance-sync.ts` | Platform fees, payouts and returns, for shops that offer them |
| `src/domain/affiliate-sync.ts` | Orders that came through affiliates; rows are replaced per time range |
| `src/domain/report-types.ts` | JSON of the reports; `web/src/lib/reports.ts` is the same file for the browser, so change both |
| `src/domain/reports/` | Report calculations: `facts.ts` reads the orders once, `build.ts` makes the reports |
| `src/domain/costs.ts` | Cost prices, written costs and fee percentages set by the seller |
| `src/domain/import.ts` | SKUs, stock, cost prices and pairs from another application's file: a check that saves nothing, then the save |
| `web/src/lib/spreadsheet.ts` | Reads .xlsx and .csv in the browser and guesses the columns; tested in `test/spreadsheet.test.ts` |
| `src/domain/chat.ts` | Count of waiting chats, order and product details for the chat cards, ready replies |
| `src/domain/webhook.ts` | Signature and timestamp verification |
| `src/web/server.ts` | HTTP routing, sessions, login, webhook, label streaming, static files |
| `src/web/api.ts` | JSON endpoints behind the dashboard; `web/src/lib/api.ts` is the same contract on the browser side, so change both |
| `src/web/messages.ts` | Plain explanations for error codes and outcomes |
| `web/src/pages/` | One React file per page |
| `web/src/components/` | `ui` (shadcn/ui), `shared` (used by every page), and one folder per area |
| `web/src/lib/report-scope.ts` | The shop choice of the home and report pages, and which shops may be added up |
| `web/src/index.css` | The colours: states (`ok`, `warn`, `bad`, `info`) and charts (`--chart-1` to `--chart-7`). Use these names, not hex values |
| `test/` | `node:test` suites; `helpers.ts` builds an in-memory harness |

## Rules for figures

- Sales are item price x quantity of orders created in the period, without unpaid and cancelled orders, and for Scalev without draft, pending and returned ones (`src/domain/order-state.ts`, which also decides what an order does to the stock). Do not use `orders.total_amount`: it means something else on each platform.
- Days are WIB. Amounts in another currency are counted, not added.
- `null` means not known and is never shown as 0. Say what is missing (`quality`, `coverage`).
- The platform's own fees win over the seller's percentage. A profit that rests on a percentage or on missing costs is labelled as an estimate.
- Charts are our own SVG in `web/src/components/charts`. A shop keeps its colour whatever the filter. A donut only shows parts that really add up to its total; more than seven parts go through `foldParts`.

## Checks before you finish

```sh
npm run typecheck
npm test
npm run build
```

Open the changed page in demo mode (`npm run demo`) at desktop and phone width, and check the browser console for policy errors.

Add a test for every change to stock, the outbox, sync or webhook handling. Include the failure path (a failed dependency, a revoked permission, stale data, a timeout or a cancel), not only the happy path.

## Adding a platform or capability

Add it to `Platform` or `Capability` in `src/cuan/types.ts` and to the labels in `src/cuan/api.ts`. The number at the Chat menu adds up all shops with `chat`: split it before Shopee gets that capability (rule 5). Gate every write on the shop's capabilities (see `shopCaps`), and show a shop without the capability as unavailable rather than as synced.
