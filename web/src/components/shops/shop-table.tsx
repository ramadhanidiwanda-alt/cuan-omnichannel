import { CELL, HEAD, ROW_HIT, rowClass } from "@/components/shared/workspace"
import { ShopStateBadge } from "@/components/shops/shop-state"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Shop } from "@/lib/api"
import { ago, number, PLATFORM, shopKey, shopName } from "@/lib/format"
import { cn } from "@/lib/utils"

export function ShopTable({ shops, readyOf, active, onOpen }: {
  shops: Shop[]
  /** Orders to ship, or null while that is not known. */
  readyOf: (shop: Shop) => number | null
  active: string | null
  onOpen: (key: string) => void
}) {
  return (
    <Table className="table-fixed text-[13.5px]">
      <TableHeader>
        <TableRow>
          <TableHead className={cn(HEAD, "pl-4 md:pl-5")}>Toko</TableHead>
          <TableHead className={cn(HEAD, "hidden w-28 text-right @xl:table-cell")}>Perlu dikirim</TableHead>
          <TableHead className={cn(HEAD, "hidden w-20 text-right @3xl:table-cell")}>Varian</TableHead>
          <TableHead className={cn(HEAD, "hidden w-48 pl-6 @3xl:table-cell")}>Terakhir dimuat</TableHead>
          <TableHead className={cn(HEAD, "w-39")}>Keadaan</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shops.map((shop) => {
          const key = shopKey(shop)
          const ready = readyOf(shop)
          return (
            <TableRow key={key} className={rowClass(key === active)}>
              <TableCell className={cn(CELL, "pl-4 md:pl-5")}>
                <button type="button" aria-current={key === active ? "true" : undefined} className={cn(ROW_HIT, "break-words")} onClick={() => onOpen(key)}>{shopName(shop)}</button>
                <span className="block text-xs text-muted-foreground">{PLATFORM[shop.platform]} · <span className="font-mono break-all">{shop.shopId}</span></span>
              </TableCell>
              <TableCell className={cn(CELL, "hidden text-right tabular-nums @xl:table-cell")}>{ready === null ? "–" : number(ready)}</TableCell>
              <TableCell className={cn(CELL, "hidden text-right tabular-nums @3xl:table-cell")}>{shop.variants || shop.products.lastOkAt ? number(shop.variants) : "–"}</TableCell>
              <TableCell className={cn(CELL, "hidden pl-6 text-[13px] @3xl:table-cell")}>
                {([["orders", "Pesanan"], ["products", "Produk"]] as const).map(([what, label]) => shop.caps.includes(what) ? (
                  <span key={what} className="block">{label} {shop[what].lastOkAt ? ago(shop[what].lastOkAt) : "belum dimuat"}</span>
                ) : null)}
              </TableCell>
              <TableCell className={CELL}><ShopStateBadge shop={shop} /></TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
