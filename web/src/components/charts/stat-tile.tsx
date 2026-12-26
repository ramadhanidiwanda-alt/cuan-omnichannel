import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from "lucide-react"
import { Link } from "react-router"

import { percent } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { StatTileProps } from "./types"

function Change({ ratio, upIsGood }: { ratio: number | null; upIsGood: boolean }) {
  if (ratio === null || !Number.isFinite(ratio)) return <p className="text-xs text-muted-foreground">Belum ada pembanding</p>
  // Less than half a tenth of a percent would read "naik 0%".
  const flat = Math.abs(ratio) < 0.0005
  const up = ratio > 0
  const Icon = flat ? MinusIcon : up ? ArrowUpIcon : ArrowDownIcon
  return (
    <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
      <span className={cn("inline-flex items-center gap-0.5 font-semibold", flat ? undefined : up === upIsGood ? "text-[#145c34]" : "text-[#a8201a]")}>
        <Icon aria-hidden className="size-3.5" />{flat ? "Sama" : `${up ? "Naik" : "Turun"} ${percent(Math.abs(ratio))}`}
      </span>
      dari periode sebelumnya
    </p>
  )
}

export function StatTile({ label, value, change, note, href }: StatTileProps) {
  return (
    <div className={cn("relative flex flex-col gap-1 rounded-lg border bg-card p-3.5", href && "hover:border-input")}>
      <p className="text-[13px] text-muted-foreground">
        {href ? <Link to={href} className="outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring">{label}</Link> : label}
      </p>
      <p className="text-xl leading-7 font-semibold tracking-tight break-words">{value}</p>
      {change ? <Change {...change} /> : null}
      {/* Above the stretched link, so a link inside the note keeps working. */}
      {note ? <div className="text-xs text-muted-foreground [&_a]:relative [&_a]:z-[1] [&_a]:font-medium [&_a]:text-primary [&_a]:hover:underline">{note}</div> : null}
    </div>
  )
}
