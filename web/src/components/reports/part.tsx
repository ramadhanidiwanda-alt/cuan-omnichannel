import type { ReactNode } from "react"

import { ChartCard } from "@/components/charts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

interface QueryLike<T> { data: T | undefined; error: { message: string } | null; refetch: () => unknown; isPlaceholderData?: boolean }

/** A card that reads another report than the rest of its page. It waits, or fails, on its own. */
export function Part<T>({ title, query, className, children }: { title: string; query: QueryLike<T>; className?: string; children: (data: T) => ReactNode }) {
  const { data, error } = query
  if (data) return <div className={cn("*:h-full transition-opacity", query.isPlaceholderData && "pointer-events-none opacity-45", className)} aria-busy={query.isPlaceholderData || undefined}>{children(data)}</div>
  return (
    <ChartCard title={title} className={className}>
      {error ? (
        <div role="alert" className="rounded-lg bg-bad-soft px-3.5 py-3 text-sm text-bad">
          <p>Belum bisa dimuat. {error.message}</p><Button size="sm" variant="outline" className="mt-2 text-foreground" onClick={() => void query.refetch()}>Coba lagi</Button>
        </div>
      ) : <Skeleton role="status" aria-label={`Sedang memuat ${title}`} className="h-52 w-full" />}
    </ChartCard>
  )
}
