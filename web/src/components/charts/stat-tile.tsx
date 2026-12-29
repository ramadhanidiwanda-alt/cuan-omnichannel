import { ArrowDownIcon, ArrowUpIcon, MinusIcon } from "lucide-react"
import { Link } from "react-router"

import { InfoTip } from "@/components/shared/info-tip"
import { percent } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { StatTileProps } from "./types"

function Change({ ratio, upIsGood }: { ratio: number | null; upIsGood: boolean }) {
  if (ratio === null || !Number.isFinite(ratio)) return <p className="text-[13px] text-muted-foreground">Belum ada pembanding</p>
  // Less than half a tenth of a percent would read "naik 0%".
  const flat = Math.abs(ratio) < 0.0005
  const up = ratio > 0
  const Icon = flat ? MinusIcon : up ? ArrowUpIcon : ArrowDownIcon
  return (
    <p className="flex flex-wrap items-center gap-x-1 text-[13px] text-muted-foreground">
      <span className={cn("inline-flex items-center gap-0.5 font-semibold", flat ? undefined : up === upIsGood ? "text-ok" : "text-bad")}>
        <Icon aria-hidden className="size-3.5" />{flat ? "Sama" : `${up ? "Naik" : "Turun"} ${percent(Math.abs(ratio))}`}
      </span>
      dari periode sebelumnya
    </p>
  )
}

export function StatTile({ label, value, change, note, info, href }: StatTileProps) {
  return (
    <div className={cn("relative flex min-w-0 flex-col gap-1 bg-card px-5 py-4.5", href && "hover:bg-muted")}>
      <div className="flex items-center gap-1 text-sm text-soft-foreground">
        {href ? <Link to={href} className="outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">{label}</Link> : label}
        {info ? <InfoTip about={label}>{info}</InfoTip> : null}
      </div>
      <p className="text-2xl leading-8 font-semibold tracking-tight break-words">{value}</p>
      {change ? <Change {...change} /> : null}
      {/* Above the stretched link, so a link inside the note keeps working. */}
      {note ? <div className="text-[13px] text-muted-foreground [&_a]:relative [&_a]:z-[1] [&_a]:font-medium [&_a]:text-primary [&_a]:hover:underline">{note}</div> : null}
    </div>
  )
}
