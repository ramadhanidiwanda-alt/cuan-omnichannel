import { CircleAlertIcon, CircleCheckIcon, InfoIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react"

import { EmptyState, LoadError, LoadingRows } from "@/components/shared/page"
import type { ActivityData } from "@/lib/api"
import { time } from "@/lib/format"
import { useApi } from "@/lib/queries"
import { cn } from "@/lib/utils"

type Level = ActivityData["rows"][number]["level"]
const LEVEL: Record<Level, { label: string; icon: LucideIcon; className: string }> = {
  info: { label: "Info", icon: InfoIcon, className: "text-muted-foreground" },
  ok: { label: "Berhasil", icon: CircleCheckIcon, className: "text-emerald-700" },
  warn: { label: "Perhatian", icon: TriangleAlertIcon, className: "text-amber-700" },
  error: { label: "Gagal", icon: CircleAlertIcon, className: "text-destructive" },
}

/** Mounted only while its tab is open, so the log is read only then. */
export function ActivityTimeline() {
  const query = useApi<ActivityData>("/api/activity")
  return (
    <div className="text-[13.5px]">
      {query.error ? <LoadError error={query.error} retry={() => void query.refetch()} title="Catatan belum bisa dimuat" /> : null}
      {!query.data ? (query.error ? null : <LoadingRows />) : query.data.rows.length === 0 ? (
        <EmptyState title="Belum ada catatan" />
      ) : (
        <ol className="divide-y">
          {query.data.rows.map((row) => {
            const { label, icon: Icon, className } = LEVEL[row.level]
            return (
              <li key={row.id} className="flex gap-3 px-4 py-2.5 md:px-5">
                <Icon className={cn("mt-0.5 size-4 shrink-0", className)} aria-label={label} />
                <div className="flex min-w-0 flex-1 flex-col gap-x-4 sm:flex-row sm:justify-between">
                  <p className="min-w-0 break-words">{row.message}</p>
                  <time dateTime={row.at} className="shrink-0 text-xs text-muted-foreground tabular-nums">{time(row.at)}</time>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
