import { percent } from "@/lib/format"
import { slotColor } from "./scale"
import type { RadialProps } from "./types"

const SIZE = 168
const RADIUS = 72
const THICK = 14

/** The number stands in the middle, so the ring only has to give the impression. */
export function Radial({ label, value, note, slot = 1 }: RadialProps) {
  const round = 2 * Math.PI * RADIUS
  const share = value === null ? 0 : Math.max(0, Math.min(1, value))
  return (
    <div role="img" aria-label={`${label}: ${value === null ? "belum diketahui" : percent(value)} ${note}`} className="relative mx-auto w-fit">
      <svg aria-hidden width={SIZE} height={SIZE} className="block -rotate-90">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="var(--secondary)" strokeWidth={THICK} />
        {share > 0 ? <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke={slotColor(slot)} strokeWidth={THICK} strokeDasharray={`${share * round} ${round}`} /> : null}
      </svg>
      <div aria-hidden className="absolute inset-0 m-auto flex size-30 flex-col items-center justify-center text-center">
        <span className={value === null ? "text-sm font-semibold" : "text-2xl leading-8 font-semibold tracking-tight"}>{value === null ? "Belum diketahui" : percent(value)}</span>
        <span className="text-[13px] leading-4 text-muted-foreground">{note}</span>
      </div>
    </div>
  )
}
