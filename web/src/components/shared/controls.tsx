import { useEffect, useRef, useState, type ReactNode } from "react"
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RadioGroupItem } from "@/components/ui/radio-group"
import type { Platform, Shop } from "@/lib/api"
import { number, shopKey, shortShopName } from "@/lib/format"
import { cn } from "@/lib/utils"

const MARK: Record<Platform | "group", [text: string, look: string]> = {
  shopee: ["S", "bg-[#c43e1c]"], tiktok_shop: ["T", "bg-[#17201b]"], scalev: ["Sc", "bg-[#1f6388]"], group: ["+", "bg-[#59635d]"],
}
/** The small square that names a platform next to its label. */
export function PlatformMark({ of, className }: { of: Platform | "group"; className?: string }) {
  const [text, look] = MARK[of]
  return <span aria-hidden className={cn("flex size-5.5 shrink-0 items-center justify-center rounded-md text-xs font-semibold text-white", look, className)}>{text}</span>
}

export interface SwitchOption { key: string; label: string; mark: Platform | "group"; /** For example the number of late orders. */ alert?: string; /** A number that asks for attention without being a problem. */ count?: string }

/** One choice out of a few shops, all in view. More than five would not fit, so those get a list. */
export function ShopSwitch({ label, options, value, onChange }: { label: string; options: SwitchOption[]; value: string; onChange: (key: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  // On a phone the choices scroll sideways; the chosen one must be in view.
  useEffect(() => { box.current?.querySelector("[aria-pressed=true]")?.scrollIntoView({ inline: "nearest", block: "nearest" }) }, [value])
  if (options.length < 2) return null
  if (options.length > 5) {
    return (
      <NativeSelect className="max-w-60" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <NativeSelectOption key={o.key} value={o.key}>{o.label}{o.alert ?? o.count ? ` (${o.alert ?? o.count})` : ""}</NativeSelectOption>)}
      </NativeSelect>
    )
  }
  return (
    <div ref={box} role="group" aria-label={label} className="flex max-w-full gap-0.5 overflow-x-auto rounded-xl bg-muted p-1 [scrollbar-width:none]">
      {options.map((o) => {
        const on = o.key === value
        return (
          <button
            key={o.key} type="button" aria-pressed={on} onClick={() => onChange(o.key)} title={o.label}
            className={cn(
              "flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-soft-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:h-10",
              on && "bg-background text-foreground shadow-sm",
            )}
          >
            <PlatformMark of={o.mark} /><span className="max-w-40 truncate">{o.label}</span>
            {o.alert ? <span className="text-xs font-semibold text-bad">{o.alert}</span> : null}
            {o.count ? <span className="rounded-md bg-info-soft px-1.5 text-xs leading-5 font-semibold text-info tabular-nums">{o.count}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

/** Picks one shop. Orders and products are always shown for one shop at a time. */
export function ShopPicker({ shops, value, onChange, late, counts }: { shops: Shop[]; value: Shop; onChange: (key: string) => void; /** Late orders per shop, by shopKey. */ late?: Map<string, number>; /** Another number per shop, by shopKey. */ counts?: Map<string, string> }) {
  return (
    <ShopSwitch label="Pilih toko" value={shopKey(value)} onChange={onChange} options={shops.map((s) => {
      const n = late?.get(shopKey(s))
      return { key: shopKey(s), label: shortShopName(s, shops), mark: s.platform, alert: n ? `${number(n)} telat` : undefined, count: counts?.get(shopKey(s)) }
    })} />
  )
}

/** A short row of choices that exclude each other, such as periods or deadlines. */
export function Segments<T extends string>({ label, value, onChange, options, className }: { label: string; value: T | null; onChange: (value: T) => void; options: Array<{ value: T; label: string; count?: number | null }>; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("flex max-w-full gap-0.5 overflow-x-auto rounded-xl bg-muted p-1 [scrollbar-width:none]", className)}>
      {options.map((o) => (
        <button
          key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={cn(
            "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium whitespace-nowrap text-soft-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:h-10",
            o.value === value && "bg-background text-foreground shadow-sm",
          )}
        >
          {o.label}{o.count === null || o.count === undefined ? null : <span className="font-normal text-muted-foreground tabular-nums">{number(o.count)}</span>}
        </button>
      ))}
    </div>
  )
}

/** Search box that reports the text 300 ms after typing stops. */
export function SearchBox({ value, onSearch, placeholder }: { value: string; onSearch: (text: string) => void; placeholder: string }) {
  const [text, setText] = useState(value)
  // The address changed outside this box (a menu click, back): show that value instead of searching again.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    setText(value)
  }
  useEffect(() => {
    if (text === value) return
    const timer = setTimeout(() => onSearch(text), 300)
    return () => clearTimeout(timer)
  }, [text, value, onSearch])
  return (
    <InputGroup className="w-full max-w-md flex-1 basis-52">
      <InputGroupAddon><SearchIcon /></InputGroupAddon>
      <InputGroupInput type="search" aria-label={placeholder} placeholder={placeholder} value={text} maxLength={80} onChange={(e) => setText(e.target.value)} />
    </InputGroup>
  )
}

export function Pager({ page, pageSize, total, onPage, inCard }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; /** Lines up with the narrower padding of a card. */ inCard?: boolean }) {
  if (total === 0) return null
  const last = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className={cn("flex shrink-0 items-center justify-between gap-2 border-t bg-background px-4 py-2 text-[13px] text-muted-foreground", !inCard && "md:px-8")}>
      <span>{number((page - 1) * pageSize + 1)}–{number(Math.min(page * pageSize, total))} dari {number(total)}</span>
      <div className="flex gap-1">
        <Button size="icon-sm" variant="outline" aria-label="Halaman sebelumnya" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeftIcon /></Button>
        <Button size="icon-sm" variant="outline" aria-label="Halaman berikutnya" disabled={page >= last} onClick={() => onPage(page + 1)}><ChevronRightIcon /></Button>
      </div>
    </div>
  )
}

/** One bordered choice inside a RadioGroup. */
export function Choice({ value, children }: { value: string; children: ReactNode }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-input bg-background px-3 py-2 has-data-checked:border-primary has-data-checked:bg-selected">
      <RadioGroupItem value={value} />
      <span className="min-w-0 flex-1 font-medium break-words">{children}</span>
    </label>
  )
}
