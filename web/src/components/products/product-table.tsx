import { variantKey, variantTitle } from "@/components/products/sku"
import { ChangeBadge } from "@/components/shared/badges"
import { CELL, HEAD, ROW_HIT, rowClass } from "@/components/shared/workspace"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { VariantRow } from "@/lib/api"
import { money, number } from "@/lib/format"
import { cn } from "@/lib/utils"

interface Props {
  variants: VariantRow[]
  sendOn: boolean
  active: string | null
  selected: Set<string>
  onSelect: (keys: string[], on: boolean) => void
  onOpen: (key: string) => void
}

export function ProductTable({ variants, sendOn, active, selected, onSelect, onOpen }: Props) {
  const unpaired = variants.filter((v) => !v.masterSku).map(variantKey)
  const picked = unpaired.filter((key) => selected.has(key)).length
  return (
    <Table className="table-fixed text-[13.5px]">
      <TableHeader>
        <TableRow>
          <TableHead className={cn(HEAD, "w-11 pl-4")}>
            {unpaired.length ? (
              <Checkbox aria-label="Pilih semua yang belum dipasangkan di halaman ini"
                checked={picked === 0 ? false : picked === unpaired.length ? true : "indeterminate"} onCheckedChange={(on) => onSelect(unpaired, on === true)} />
            ) : null}
          </TableHead>
          <TableHead className={HEAD}>Produk</TableHead>
          <TableHead className={cn(HEAD, "hidden w-28 text-right @2xl:table-cell")}>Harga</TableHead>
          <TableHead className={cn(HEAD, "hidden w-24 text-right @xl:table-cell")}>Stok di toko</TableHead>
          <TableHead className={cn(HEAD, "w-32 @xl:w-42")}>SKU stok</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {variants.map((v) => {
          const key = variantKey(v)
          const change = v.priceChange && v.priceChange.status !== "sent" && v.priceChange.status !== "superseded" ? v.priceChange : null
          const badge = change ? <span className="mt-1 flex items-center gap-1 text-xs @2xl:justify-end"><span className="@2xl:hidden">Harga</span><ChangeBadge status={change.status} sendOn={sendOn} /></span> : null
          return (
            <TableRow key={key} className={rowClass(key === active)}>
              <TableCell className={cn(CELL, "pl-4")}>
                {v.masterSku ? null : <Checkbox className="z-[1] mt-0.5" aria-label={`Pilih ${variantTitle(v)}`} checked={selected.has(key)} onCheckedChange={(on) => onSelect([key], on === true)} />}
              </TableCell>
              <TableCell className={CELL}>
                <button type="button" aria-current={key === active ? "true" : undefined} className={cn(ROW_HIT, "break-words")} onClick={() => onOpen(key)}>{v.productName}</button>
                <span className="block text-xs break-words text-muted-foreground">{v.variantName ?? "Tanpa varian"} · <span className="font-mono">{v.sku ?? "tanpa SKU"}</span></span>
                <span className="block text-xs text-muted-foreground tabular-nums @2xl:hidden">{money(v.price)}<span className="@xl:hidden">, stok {v.stock === null ? "tidak diberikan" : number(v.stock)}</span>{badge}</span>
              </TableCell>
              <TableCell className={cn(CELL, "hidden text-right tabular-nums @2xl:table-cell")}>{money(v.price)}{badge}</TableCell>
              <TableCell className={cn(CELL, "hidden text-right tabular-nums @xl:table-cell")}>{v.stock === null ? <span className="text-xs text-muted-foreground">Tidak diberikan</span> : number(v.stock)}</TableCell>
              <TableCell className={CELL}>
                {v.masterSku ? <span className="font-mono text-[12.5px] break-all">{v.masterSku}</span> : <span className="text-[13px] font-medium text-[#7f4500]">Belum dipasangkan</span>}
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
