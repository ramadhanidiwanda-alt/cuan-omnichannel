import { useId, useState } from "react"
import { ChartNoAxesColumnIcon, TableIcon } from "lucide-react"

import { InfoTip } from "@/components/shared/info-tip"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"
import type { ChartCardProps, TableView } from "./types"

function Numbers({ table, label }: { table: TableView; label: string }) {
  const side = (i: number) => (table.numeric?.includes(i) ? "text-right tabular-nums" : undefined)
  return (
    <div role="region" aria-label={label} tabIndex={0} className="max-h-96 overflow-auto rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring [&_[data-slot=table-container]]:overflow-visible">
      <Table className="text-[13px]">
        <TableHeader>
          <TableRow>{table.head.map((h, i) => <TableHead key={i} scope="col" className={cn("sticky top-0 h-9 bg-muted text-[13px] text-muted-foreground", side(i))}>{h}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {table.rows.map((row, r) => <TableRow key={r}>{row.map((c, i) => <TableCell key={i} className={cn("max-w-72", side(i) ?? "min-w-24 break-words whitespace-normal")}>{c}</TableCell>)}</TableRow>)}
        </TableBody>
      </Table>
    </div>
  )
}

export function ChartCard({ title, description, info, table, empty, action, className, children }: ChartCardProps) {
  const id = useId()
  const [asTable, setAsTable] = useState(false)
  const showTable = asTable && table !== undefined
  return (
    <section aria-labelledby={id} className={cn("min-w-0 rounded-xl border bg-card p-5", className)}>
      <header className="mb-3 flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-36">
          <div className="flex items-center gap-1"><h2 id={id} className="text-base font-semibold">{title}</h2>{info ? <InfoTip about={title}>{info}</InfoTip> : null}</div>
          {description ? <div className="text-[13px] text-muted-foreground">{description}</div> : null}
        </div>
        {empty ? null : (
          <div className="flex flex-wrap items-center gap-2">
            {action}
            {table ? (
              <Button size="sm" variant="ghost" aria-label={`${showTable ? "Lihat grafik" : "Lihat tabel"}: ${title}`} onClick={() => setAsTable(!showTable)}>
                {showTable ? <ChartNoAxesColumnIcon /> : <TableIcon />}
                <span className="max-sm:hidden">{showTable ? "Lihat grafik" : "Lihat tabel"}</span><span className="sm:hidden">{showTable ? "Grafik" : "Tabel"}</span>
              </Button>
            ) : null}
          </div>
        )}
      </header>
      {empty ? <p className="rounded-md border border-dashed px-4 py-8 text-center text-[13px] text-muted-foreground">{empty}</p>
        : showTable ? <Numbers table={table} label={`Tabel ${title}`} /> : children}
    </section>
  )
}
