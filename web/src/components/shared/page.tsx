import type { ReactNode } from "react"
import { AlertTriangleIcon, InboxIcon, RefreshCwIcon, type LucideIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import type { SyncState } from "@/lib/api"
import { ago } from "@/lib/format"

export function LoadingRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2 p-4 md:p-5" role="status" aria-label="Sedang memuat">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  )
}

/** A failed read. Never shown as empty data. */
export function LoadError({ error, retry, title = "Data belum bisa dimuat" }: { error: { message: string }; retry?: () => void; title?: string }) {
  return (
    <Alert variant="destructive" className="rounded-none border-0 border-b bg-[#fce9e7] px-4 md:px-5">
      <AlertTriangleIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{error.message}</p>
        {retry ? <Button size="sm" variant="outline" className="mt-2 text-foreground" onClick={retry}>Coba lagi</Button> : null}
      </AlertDescription>
    </Alert>
  )
}

export function EmptyState({ icon: Icon = InboxIcon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <Empty className="py-16">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Icon /></EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {children ? <EmptyDescription>{children}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  )
}

/** When the shop's data was last read, with a reload button. */
export function SyncButton({ sync, onSync, pending }: { sync: SyncState; onSync: () => void; pending?: boolean }) {
  const running = pending || sync.state === "running"
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="max-w-22 leading-tight sm:max-w-none">{running ? "Sedang memuat…" : sync.lastOkAt ? `Dimuat ${ago(sync.lastOkAt)}` : "Belum pernah dimuat"}</span>
      <Button variant="outline" aria-label="Muat ulang" onClick={onSync} disabled={running}>
        {running ? <Spinner /> : <RefreshCwIcon />} <span className="hidden sm:inline">Muat ulang</span>
      </Button>
    </div>
  )
}

/** Shown above old rows when the last load failed, so old data is not taken for new. */
export function SyncProblem({ sync, what }: { sync: SyncState; what: string }) {
  if (!sync.error) return null
  return (
    <LoadError
      title={`${what} terbaru belum bisa dimuat`}
      error={{ message: `${sync.error.message}${sync.lastOkAt ? ` Yang tampil adalah data ${ago(sync.lastOkAt)}.` : ""}` }}
    />
  )
}
