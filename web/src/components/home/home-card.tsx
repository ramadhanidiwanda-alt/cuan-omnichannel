import { useId, type ReactNode } from "react"
import { Link } from "react-router"

import { cn } from "@/lib/utils"

export function HomeCard({ title, note, more, className, children }: { title: string; note?: ReactNode; more?: { to: string; label: string }; className?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={cn("min-w-0 rounded-xl border bg-card p-5", className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 id={id} className="text-base font-semibold">{title}</h2>{note ? <p className="text-[13px] text-muted-foreground">{note}</p> : null}</div>
        {more ? <Link to={more.to} className="shrink-0 rounded-sm text-sm leading-6 font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{more.label}</Link> : null}
      </div>
      {children}
    </section>
  )
}
