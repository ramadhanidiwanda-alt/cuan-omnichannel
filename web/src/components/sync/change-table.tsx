import { EmptyState } from "@/components/shared/page"
import { ChangeBadge } from "@/components/shared/badges"
import { CELL, HEAD, ROW_HIT, rowClass } from "@/components/shared/workspace"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Change } from "@/lib/api"
import { number, time } from "@/lib/format"
import { cn } from "@/lib/utils"

export const KIND: Record<Change["kind"], string> = { stock: "Stok", price: "Harga", ship: "Pengiriman", label: "Label", message: "Balasan chat" }

export function ChangeTable({ rows, total, emptyTitle, sendOn, shopLabel, active, onOpen }: {
  rows: Change[]; total: number; emptyTitle: string; sendOn: boolean; shopLabel: (change: Change) => string; active: number | null; onOpen: (id: number) => void
}) {
  const older = total - rows.length
  return (
    <>
      {rows.length === 0 ? (older > 0 ? null : <EmptyState title={emptyTitle} />) : (
        <Table className="table-fixed text-[13.5px]">
          <TableHeader>
            <TableRow>
              <TableHead className={cn(HEAD, "pl-4")}>Perubahan</TableHead>
              <TableHead className={cn(HEAD, "hidden w-34 @2xl:table-cell")}>Toko</TableHead>
              <TableHead className={cn(HEAD, "hidden w-36 @2xl:table-cell")}>Waktu</TableHead>
              <TableHead className={cn(HEAD, "w-30")}>Keadaan</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className={rowClass(row.id === active)}>
                <TableCell className={cn(CELL, "pl-4")}>
                  <button type="button" aria-current={row.id === active ? "true" : undefined} className={cn(ROW_HIT, "font-medium break-words")} onClick={() => onOpen(row.id)}>{row.summary}</button>
                  <span className="block text-xs text-muted-foreground">{KIND[row.kind]}<span className="@2xl:hidden"> · {shopLabel(row)} · {time(row.updatedAt)}</span></span>
                </TableCell>
                <TableCell className={cn(CELL, "hidden break-words @2xl:table-cell")}>{shopLabel(row)}</TableCell>
                <TableCell className={cn(CELL, "hidden text-muted-foreground tabular-nums @2xl:table-cell")}>{time(row.updatedAt)}</TableCell>
                <TableCell className={CELL}><ChangeBadge status={row.status} sendOn={sendOn} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {older > 0 ? (
        <p className="p-4 text-[13px] text-muted-foreground md:px-5">{number(older)} perubahan yang lebih lama tidak tampil di sini. Halaman ini hanya memuat 200 perubahan terbaru.</p>
      ) : null}
    </>
  )
}
