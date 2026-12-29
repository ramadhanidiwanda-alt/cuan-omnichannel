import { useState } from "react"
import { useSearchParams } from "react-router"

import { Segments } from "@/components/shared/controls"
import { Input } from "@/components/ui/input"
import { addDays, dayLabel, dayLabelLong, wibToday } from "@/lib/format"

const PERIODS = [["7", "7 hari"], ["30", "30 hari"], ["90", "90 hari"], ["bulan-ini", "Bulan ini"], ["bulan-lalu", "Bulan lalu"], ["atur", "Atur sendiri"]] as const
type PeriodKey = (typeof PERIODS)[number][0]
interface Range { from: string; to: string }

/** The server reads at most this many days at once. */
const MAX_DAYS = 366

function problem({ from, to }: Range): string | null {
  const real = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= "2015-01-01" && !Number.isNaN(Date.parse(d)) && addDays(d, 0) === d
  if (!real(from) || !real(to)) return "Isi kedua tanggalnya dulu."
  if (from > to) return "Tanggal mulai harus sebelum tanggal akhir."
  if (to > wibToday()) return "Tanggal akhir paling jauh hari ini."
  if (addDays(from, MAX_DAYS - 1) < to) return `Paling panjang ${MAX_DAYS} hari sekaligus.`
  return null
}

function rangeOf(period: PeriodKey, custom: Range): Range {
  const today = wibToday()
  const month = `${today.slice(0, 7)}-01`
  if (period === "bulan-ini") return { from: month, to: today }
  if (period === "bulan-lalu") {
    const to = addDays(month, -1)
    return { from: `${to.slice(0, 7)}-01`, to }
  }
  if (period === "atur" && problem(custom) === null) return custom
  return { from: addDays(today, 1 - (period === "7" ? 7 : period === "90" ? 90 : 30)), to: today }
}

/** Two dates, always in view. They count only once they make sense, because a date field reports half-typed years too. */
function CustomDates({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  const [draft, setDraft] = useState(range)
  // Another period was chosen outside this field: show its dates.
  const [seen, setSeen] = useState(range)
  if (seen.from !== range.from || seen.to !== range.to) {
    setSeen(range)
    setDraft(range)
  }
  const wrong = problem(draft)
  const edit = (next: Range) => {
    setDraft(next)
    if (problem(next) === null) onChange(next)
  }
  const field = "bg-background sm:w-38"
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm max-sm:w-full sm:px-2">
      <label className="flex items-center gap-2 max-sm:flex-1 max-sm:basis-36 max-sm:flex-col max-sm:items-start max-sm:gap-1">Dari
        <Input type="date" className={field} value={draft.from} max={wibToday()} aria-invalid={wrong !== null} onChange={(e) => edit({ ...draft, from: e.target.value })} /></label>
      <label className="flex items-center gap-2 max-sm:flex-1 max-sm:basis-36 max-sm:flex-col max-sm:items-start max-sm:gap-1">sampai
        <Input type="date" className={field} value={draft.to} max={wibToday()} aria-invalid={wrong !== null} onChange={(e) => edit({ ...draft, to: e.target.value })} /></label>
      {wrong ? <p role="alert" className="text-[13px] text-bad">{wrong} Laporan masih memakai tanggal sebelumnya.</p> : null}
    </div>
  )
}

/** The period of a report page, kept in the address. `query` is its part of a report address. */
export function usePeriod() {
  const [params, setParams] = useSearchParams()
  const key = PERIODS.find(([k]) => k === params.get("periode"))?.[0] ?? "30"
  const range = rangeOf(key, { from: params.get("dari") ?? "", to: params.get("sampai") ?? "" })
  const change = (next: Record<string, string | null>) => {
    const out = new URLSearchParams(params)
    for (const [name, value] of Object.entries(next)) if (value === null) out.delete(name); else out.set(name, value)
    setParams(out, { replace: true })
  }
  return { key, range, change, query: `from=${range.from}&to=${range.to}`, text: `${dayLabelLong(range.from)} sampai ${dayLabelLong(range.to)} (WIB)` }
}

export function PeriodBar({ period: { key, range, change } }: { period: ReturnType<typeof usePeriod> }) {
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1
  return (
    <div role="group" aria-label="Periode laporan" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-muted p-1 pr-4 max-sm:p-3">
      <Segments label="Periode" className="p-0 sm:p-1" value={key} onChange={(value) => change({ periode: value, dari: null, sampai: null })}
        options={PERIODS.filter(([k]) => k !== "atur").map(([value, label]) => ({ value, label }))} />
      <CustomDates range={range} onChange={({ from, to }) => change({ periode: "atur", dari: from, sampai: to })} />
      <p className="text-[13px] text-muted-foreground sm:px-2 sm:py-1">Dibanding {dayLabel(addDays(range.from, -days))} sampai {dayLabel(addDays(range.from, -1))}</p>
    </div>
  )
}
