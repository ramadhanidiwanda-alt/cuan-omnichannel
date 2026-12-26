import { ChannelState, type ShopLabel } from "@/components/stock/channel-state"
import { ToneBadge } from "@/components/shared/badges"
import { CELL, HEAD, ROW_HIT, rowClass } from "@/components/shared/workspace"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { SkuRow } from "@/lib/api"
import { number } from "@/lib/format"
import { cn } from "@/lib/utils"

export function StockTable({ skus, limit, sendOn, shopLabel, active, onOpen }: {
  skus: SkuRow[]; limit: number; sendOn: boolean; shopLabel: ShopLabel; active: number | null; onOpen: (id: number) => void
}) {
  return (
    <Table className="table-fixed text-[13.5px]">
      <TableHeader>
        <TableRow>
          <TableHead className={cn(HEAD, "pl-4 md:pl-5 @xl:w-44")}>SKU</TableHead>
          <TableHead className={cn(HEAD, "hidden w-15 text-right @3xl:table-cell")}>Stok</TableHead>
          <TableHead className={cn(HEAD, "hidden w-21 text-right @3xl:table-cell")}>Cadangan</TableHead>
          <TableHead className={cn(HEAD, "w-26 pr-4 text-right")}>Dijual</TableHead>
          <TableHead className={cn(HEAD, "hidden pl-6 @xl:table-cell")}>Di toko</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {skus.map((s) => (
          <TableRow key={s.id} className={rowClass(s.id === active)}>
            <TableCell className={cn(CELL, "pl-4 md:pl-5")}>
              <button type="button" aria-current={s.id === active ? "true" : undefined} className={cn(ROW_HIT, "font-mono text-[12.5px] tracking-tight break-all")} onClick={() => onOpen(s.id)}>{s.sku}</button>
              <span className="block text-xs break-words text-muted-foreground">{s.name}</span>
              <span className="block text-xs text-muted-foreground tabular-nums @3xl:hidden">Stok {number(s.quantity)}, cadangan {number(s.buffer)}</span>
              {s.channels.length ? null : <span className="text-xs font-medium text-[#7f4500] @xl:hidden">Belum dipasangkan</span>}
              <span className="flex flex-wrap gap-1 pt-1 empty:hidden @xl:hidden">
                {s.channels.some((c) => c.status === "failed") ? <ToneBadge tone="bad">Gagal dikirim</ToneBadge> : null}
                {s.channels.some((c) => c.status === "unknown") ? <ToneBadge tone="warn">Belum pasti</ToneBadge> : null}
              </span>
            </TableCell>
            <TableCell className={cn(CELL, "hidden text-right tabular-nums @3xl:table-cell")}>{number(s.quantity)}</TableCell>
            <TableCell className={cn(CELL, "hidden text-right text-muted-foreground tabular-nums @3xl:table-cell")}>{number(s.buffer)}</TableCell>
            <TableCell className={cn(CELL, "pr-4 text-right")}>
              <span className="block text-base leading-5 font-semibold tabular-nums">{number(s.sellable)}</span>
              {s.sellable <= limit ? <ToneBadge tone={s.sellable === 0 ? "bad" : "warn"} className="mt-1">{s.sellable === 0 ? "Habis" : "Menipis"}</ToneBadge> : null}
            </TableCell>
            <TableCell className={cn(CELL, "hidden pl-6 @xl:table-cell")}>
              {s.channels.length ? (
                <ul className="space-y-1">
                  {s.channels.map((c) => (
                    <li key={`${c.platform}:${c.shopId}:${c.productId}:${c.variantId}`} className="flex items-center gap-2 text-xs">
                      <span className="w-24 shrink-0 truncate" title={shopLabel(c)}>{shopLabel(c)}</span>
                      <span className="w-8 shrink-0 text-right text-[13px] font-medium tabular-nums" title="Stok di toko">{c.stock === null ? "-" : number(c.stock)}</span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1"><ChannelState channel={c} sellable={s.sellable} sendOn={sendOn} /></span>
                    </li>
                  ))}
                </ul>
              ) : <span className="text-[13px] font-medium text-[#7f4500]">Belum dipasangkan</span>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
