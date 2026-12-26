import { useEffect, useState, type ReactNode } from "react"
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { RadioGroupItem } from "@/components/ui/radio-group"
import type { Shop } from "@/lib/api"
import { number, PLATFORM, shopKey } from "@/lib/format"

/** Picks one shop. Orders and products are always shown for one shop at a time. */
export function ShopPicker({ shops, value, onChange }: { shops: Shop[]; value: Shop; onChange: (key: string) => void }) {
  return (
    <NativeSelect className="max-w-48 sm:max-w-none" aria-label="Pilih toko" value={shopKey(value)} onChange={(e) => onChange(e.target.value)}>
      {shops.map((s) => (
        <NativeSelectOption key={shopKey(s)} value={shopKey(s)}>
          {s.name ? `${s.name} (${PLATFORM[s.platform]})` : `${PLATFORM[s.platform]} · ${s.shopId}`}
        </NativeSelectOption>
      ))}
    </NativeSelect>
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

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (page: number) => void }) {
  if (total === 0) return null
  const last = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-background px-4 py-1.5 text-[13px] text-muted-foreground md:px-5">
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
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-input bg-background px-3 py-2 has-data-checked:border-primary has-data-checked:bg-[#eef2fe]">
      <RadioGroupItem value={value} />
      <span className="min-w-0 flex-1 font-medium break-words">{children}</span>
    </label>
  )
}
