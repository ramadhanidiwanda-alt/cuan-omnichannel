import { Link } from "react-router"

import { deadlineTone } from "@/components/orders/rules"
import { ChangeBadge, OrderBadge } from "@/components/shared/badges"
import { CELL, HEAD, ROW_HIT, rowClass } from "@/components/shared/workspace"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { ChangeStatus, OrderRow } from "@/lib/api"
import { ago, money, number, time } from "@/lib/format"
import { cn } from "@/lib/utils"

interface ListProps {
  rows: OrderRow[]
  /** The shop can ship or make labels; without either there is nothing to select. */
  actionable: boolean
  sendOn: boolean
  /** The rows belong to the previous tab or page while the new ones load. */
  stale: boolean
  active: string | null
  selected: Set<string>
  onSelect: (ids: Set<string>) => void
  linkTo: (orderId: string) => string
  replace: boolean
  onOpen: () => void
}

function Items({ items }: { items: OrderRow["items"] }) {
  const first = items[0]
  if (!first) return <span className="text-muted-foreground">-</span>
  return (
    <>
      <span className="block truncate" title={first.name}><span className="font-medium tabular-nums">{number(first.quantity)}×</span> {first.name}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {[first.sku, items.length > 1 ? `+${number(items.length - 1)} barang lain` : null].filter(Boolean).join(" · ")}
      </span>
    </>
  )
}

export function Deadline({ shipBy, active }: { shipBy: string | null; active: boolean }) {
  if (!active || !shipBy) return <span className="text-muted-foreground">-</span>
  const tone = deadlineTone(shipBy)
  return (
    <span className={cn("block", tone === "late" ? "text-[#a8201a]" : tone === "soon" ? "text-[#7f4500]" : "text-muted-foreground")}>
      <span className="block font-medium tabular-nums">{time(shipBy)}</span>
      <span className="block text-xs">{tone === "late" ? `Terlambat ${ago(shipBy).replace(" yang lalu", "")}` : ago(shipBy)}</span>
    </span>
  )
}

/** Changes that still need the seller's eye. A finished one is shown only while the order has not moved on. */
function Changes({ row, sendOn }: { row: OrderRow; sendOn: boolean }) {
  const open = (status: ChangeStatus | null): status is ChangeStatus => status !== null && status !== "sent" && status !== "superseded"
  const shipping = open(row.shipping) || (row.shipping === "sent" && row.status === "ready_to_ship") ? row.shipping : null
  const changes = [["Kirim", shipping], ["Label", open(row.label) ? row.label : null]] as const
  return changes.map(([name, status]) => status ? (
    <span key={name} className="flex items-center gap-1 text-xs text-muted-foreground">{name} <ChangeBadge status={status} sendOn={sendOn} /></span>
  ) : null)
}

export function OrderList({ rows, actionable, sendOn, stale, active, selected, onSelect, linkTo, replace, onOpen }: ListProps) {
  const count = rows.filter((r) => selected.has(r.orderId)).length
  const all = count === 0 ? false : count === rows.length ? true : "indeterminate"
  const toggle = (id: string) => {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    onSelect(next)
  }
  return (
    <Table className={cn("table-fixed text-[13.5px]", stale && "opacity-50")} aria-busy={stale}>
      <TableHeader>
        <TableRow>
          {actionable ? (
            <TableHead className={cn(HEAD, "w-11 pl-4")}>
              <Checkbox aria-label="Pilih semua pesanan di halaman ini" checked={all} disabled={stale}
                onCheckedChange={() => onSelect(all === true ? new Set() : new Set(rows.map((r) => r.orderId)))} />
            </TableHead>
          ) : null}
          <TableHead className={cn(HEAD, "@xl:w-40", !actionable && "pl-5")}>Pesanan</TableHead>
          <TableHead className={cn(HEAD, "hidden @xl:table-cell")}>Barang</TableHead>
          <TableHead className={cn(HEAD, "hidden w-24 text-right @3xl:table-cell")}>Total</TableHead>
          <TableHead className={cn(HEAD, "w-39")}>Kirim sebelum</TableHead>
          <TableHead className={cn(HEAD, "hidden w-38 @3xl:table-cell")}>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const state = <><OrderBadge status={row.status} /><Changes row={row} sendOn={sendOn} /></>
          return (
            <TableRow key={row.orderId} className={rowClass(row.orderId === active)}>
              {actionable ? (
                <TableCell className={cn(CELL, "pl-4")}>
                  <Checkbox className="z-[1] mt-0.5" aria-label={`Pilih pesanan ${row.orderId}`} checked={selected.has(row.orderId)} disabled={stale} onCheckedChange={() => toggle(row.orderId)} />
                </TableCell>
              ) : null}
              <TableCell className={cn(CELL, !actionable && "pl-5")}>
                <Link to={linkTo(row.orderId)} replace={replace} onClick={onOpen} aria-current={row.orderId === active ? "true" : undefined} className={cn(ROW_HIT, "font-mono text-[12.5px] tracking-tight break-all")}>{row.orderId}</Link>
                <span className="block text-xs text-muted-foreground">{time(row.createdAt)}</span>
                <span className="mt-1 block @xl:hidden"><Items items={row.items} /></span>
                <span className="block text-xs text-muted-foreground tabular-nums @3xl:hidden">{money(row.total)}</span>
              </TableCell>
              <TableCell className={cn(CELL, "hidden @xl:table-cell")}><Items items={row.items} /></TableCell>
              <TableCell className={cn(CELL, "hidden text-right tabular-nums @3xl:table-cell")}>{money(row.total)}</TableCell>
              <TableCell className={CELL}>
                <Deadline shipBy={row.shipBy} active={row.status === "ready_to_ship"} />
                <span className="mt-1.5 flex flex-col items-start gap-1 @3xl:hidden">{state}</span>
              </TableCell>
              <TableCell className={cn(CELL, "hidden @3xl:table-cell")}><span className="flex flex-col items-start gap-1">{state}</span></TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}
