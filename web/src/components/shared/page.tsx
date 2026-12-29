import type { ReactNode } from "react"
import { AlertTriangleIcon, InboxIcon, RefreshCwIcon, type LucideIcon } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import type { Platform, SyncState } from "@/lib/api"
import { ago, number, PLATFORM } from "@/lib/format"

export function LoadingRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2 px-4 pt-3 pb-4 md:px-8" role="status" aria-label="Sedang memuat">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  )
}

/** A failed read. Never shown as empty data. */
export function LoadError({ error, retry, title = "Data belum bisa dimuat" }: { error: { message: string }; retry?: () => void; title?: string }) {
  return (
    <Alert variant="destructive" className="rounded-none border-0 border-b bg-bad-soft px-4 md:px-8">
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
      <span className="leading-tight whitespace-nowrap">{running ? "Sedang memuat…" : sync.lastOkAt ? `Dimuat ${ago(sync.lastOkAt)}` : "Belum pernah dimuat"}</span>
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

const NAMED = 3

/** Orders the shop listed but could not give. The other orders are up to date, so this is not a failed load. */
export function UnreadOrders({ ids, platform }: { ids: string[]; platform: Platform }) {
  const rest = ids.length - NAMED
  return (
    <>
      <strong className="font-semibold">{number(ids.length)} pesanan belum bisa dibaca:</strong>{" "}
      <span className="font-mono text-[12.5px] break-all">{ids.slice(0, NAMED).join(", ")}</span>{rest > 0 ? `, dan ${number(rest)} lagi` : ""}.
      {" "}Dicoba lagi otomatis, dan stok ikut disesuaikan begitu terbaca, jadi jangan ubah stok sendiri karena pesanan ini. Sementara itu, lihat pesanannya langsung di {PLATFORM[platform]}.
    </>
  )
}
