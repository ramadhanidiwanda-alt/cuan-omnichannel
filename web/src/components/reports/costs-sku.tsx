import { useCallback, useId, useRef, useState } from "react"
import { BoxesIcon, CheckIcon, ChevronDownIcon } from "lucide-react"

import { CostSection, isDate, parseRupiah, RemoveCost, RUPIAH_HELP, RupiahInput } from "@/components/reports/costs-input"
import { Pager, SearchBox } from "@/components/shared/controls"
import { EmptyState } from "@/components/shared/page"
import { CELL, HEAD, PANEL_LIST } from "@/components/shared/workspace"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { post } from "@/lib/api"
import { dayLabelLong, number, rupiah } from "@/lib/format"
import { useWrite } from "@/lib/queries"
import type { CostsData } from "@/lib/reports"
import { cn } from "@/lib/utils"

type SkuCost = CostsData["skus"][number]
const PAGE = 50

export function SkuCosts({ data }: { data: CostsData }) {
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<number | null>(null)
  const [from, setFrom] = useState(data.today)
  // SKUs that had no cost when the page opened stay in place after filling, so the next row does not jump away.
  const [first] = useState(() => new Set(data.skus.filter((s) => s.current === null).map((s) => s.id)))
  const inputs = useRef(new Map<number, HTMLInputElement>())
  const search = useCallback((text: string) => { setQ(text); setPage(1) }, [])

  const needle = q.trim().toLowerCase()
  const isFirst = (s: SkuCost) => s.current === null || first.has(s.id)
  const rows = data.skus
    .filter((s) => `${s.sku} ${s.name}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)) || a.sku.localeCompare(b.sku, "id"))
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE)))
  const shown = rows.slice((current - 1) * PAGE, current * PAGE)
  const missing = data.skus.filter((s) => s.current === null).length

  /** Enter goes to the next SKU that is still empty. */
  const next = (id: number) => {
    const at = shown.findIndex((s) => s.id === id)
    const target = shown.slice(at + 1).find((s) => inputs.current.has(s.id))
    if (target) inputs.current.get(target.id)?.focus()
  }

  return (
    <CostSection id="biaya-modal" title="Modal per SKU" description="Harga beli atau biaya membuat satu barang. Dipakai untuk menghitung laba.">
      {data.skus.length === 0 ? (
        <EmptyState icon={BoxesIcon} title="Belum ada SKU">Tambah SKU di halaman Stok, lalu isi modalnya di sini.</EmptyState>
      ) : <>
        <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3">
          <SearchBox value={q} onSearch={search} placeholder="Cari SKU atau nama" />
          {missing || shown.some((s) => first.has(s.id)) ? (
            <Field className="w-auto">
              <FieldLabel htmlFor="cost-from" className="text-xs">Modal baru berlaku sejak</FieldLabel>
              <Input id="cost-from" type="date" className="w-40" value={from} aria-invalid={!isDate(from)} onChange={(e) => setFrom(e.target.value)} />
            </Field>
          ) : null}
        </div>
        <p className="border-b px-4 py-2 text-[13px]" role="status">
          {missing ? <>
            <strong className="font-semibold">{number(missing)} dari {number(data.skus.length)} SKU belum punya modal.</strong>{" "}
            <span className="text-muted-foreground">Ketik angkanya lalu tekan Enter untuk lanjut ke SKU berikutnya. Penjualan sebelum tanggal berlaku memakai modal pertama ini sebagai perkiraan.</span>
          </> : "Semua SKU sudah punya modal."}
        </p>
        {rows.length === 0 ? <EmptyState icon={BoxesIcon} title="Tidak ada SKU yang cocok" /> : (
          <Table className="table-fixed text-[13.5px]">
            <TableHeader>
              <TableRow>
                <TableHead className={cn(HEAD, "pl-4")}>SKU</TableHead>
                <TableHead className={cn(HEAD, "w-46 @xl:w-64")}>Modal per barang</TableHead>
                <TableHead className={cn(HEAD, "w-12 pr-3")}><span className="sr-only">Rincian</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((s) => (
                <SkuCostRow
                  key={s.id} sku={s} today={data.today} from={from} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)}
                  onNext={() => next(s.id)}
                  inputRef={(el) => { if (el) inputs.current.set(s.id, el); else inputs.current.delete(s.id) }}
                />
              ))}
            </TableBody>
          </Table>
        )}
        <Pager inCard page={current} pageSize={PAGE} total={rows.length} onPage={setPage} />
      </>}
    </CostSection>
  )
}

function SkuCostRow({ sku, today, from, open, onToggle, onNext, inputRef }: {
  sku: SkuCost; today: string; from: string; open: boolean; onToggle: () => void; onNext: () => void; inputRef: (el: HTMLInputElement | null) => void
}) {
  const detail = useId()
  return (
    <>
      <TableRow className={cn(open && "border-b-0 bg-muted/50")}>
        <TableCell className={cn(CELL, "pl-4")}>
          <span className="block font-mono text-[12.5px] font-semibold tracking-tight break-all">{sku.sku}</span>
          <span className="block text-xs break-words text-muted-foreground">{sku.name}</span>
        </TableCell>
        <TableCell className={CELL}>
          {sku.current !== null ? <span className="font-semibold tabular-nums">{rupiah(sku.current)}</span>
            : <QuickCost sku={sku} from={from} onNext={onNext} inputRef={inputRef} />}
        </TableCell>
        <TableCell className={cn(CELL, "pr-3 text-right")}>
          <Button size="icon-sm" variant="ghost" aria-expanded={open} aria-controls={detail} aria-label={`Ubah modal dan riwayat ${sku.sku}`} onClick={onToggle}>
            <ChevronDownIcon className={cn("transition-transform", open && "rotate-180")} />
          </Button>
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow className="bg-muted/50 hover:bg-muted/50">
          <TableCell id={detail} colSpan={3} className="px-4 pt-1 pb-4 whitespace-normal"><CostDetail sku={sku} today={today} from={from} /></TableCell>
        </TableRow>
      ) : null}
    </>
  )
}

/** One field in the row, made for filling many SKUs with the keyboard. */
function QuickCost({ sku, from, onNext, inputRef }: { sku: SkuCost; from: string; onNext: () => void; inputRef: (el: HTMLInputElement | null) => void }) {
  const error = useId()
  const [text, setText] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const save = useWrite((amount: number) => post("/api/costs/sku", { skuId: sku.id, amount, from }))
  const submit = () => {
    if (save.isPending) return
    if (text.trim() === "") { onNext(); return }
    const amount = parseRupiah(text)
    if (amount === null) { setProblem(RUPIAH_HELP); return }
    if (!isDate(from)) { setProblem("Isi dulu tanggal berlakunya di atas."); return }
    setProblem(null)
    save.mutate(amount)
    onNext()
  }
  // Focus has moved on by the time a save fails, so the row itself says it.
  const message = problem ?? (save.isError ? `Belum tersimpan. ${save.error.message}` : null)
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="flex items-center gap-1">
        <RupiahInput
          ref={inputRef} value={text} placeholder="Belum diisi" aria-label={`Modal ${sku.sku}`} aria-invalid={message !== null} aria-describedby={message ? error : undefined}
          readOnly={save.isPending} onChange={(e) => { setText(e.target.value); setProblem(null); if (save.isError) save.reset() }}
        />
        <Button type="submit" size="icon-sm" variant="outline" aria-label={`Simpan modal ${sku.sku}`} disabled={text.trim() === "" || save.isPending}>
          {save.isPending ? <Spinner /> : <CheckIcon />}
        </Button>
      </div>
      {message ? <p id={error} role="alert" className="mt-1 text-xs text-destructive">{message}</p> : null}
    </form>
  )
}

function CostDetail({ sku, today, from }: { sku: SkuCost; today: string; from: string }) {
  const id = useId()
  const [text, setText] = useState("")
  const [date, setDate] = useState(sku.costs.length ? today : from)
  const [tried, setTried] = useState(false)
  const save = useWrite(
    (amount: number) => post("/api/costs/sku", { skuId: sku.id, amount, from: date }),
    () => { setText(""); setTried(false) },
  )
  const amount = parseRupiah(text)
  const replaced = sku.costs.find((c) => c.from === date)
  const submit = () => {
    setTried(true)
    if (amount !== null && isDate(date) && !save.isPending) save.mutate(amount)
  }
  return (
    <div className="grid gap-4 @xl:grid-cols-2">
      <form className="grid content-start gap-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor={`${id}-amount`}>Modal baru</FieldLabel>
            <RupiahInput id={`${id}-amount`} autoFocus value={text} placeholder={sku.current === null ? "12.500" : number(sku.current)}
              aria-invalid={tried && amount === null} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-from`}>Berlaku sejak</FieldLabel>
            <Input id={`${id}-from`} type="date" value={date} aria-invalid={tried && !isDate(date)} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {tried && amount === null ? <FieldError>{RUPIAH_HELP}</FieldError>
          : tried && !isDate(date) ? <FieldError>Pilih tanggal berlakunya.</FieldError>
          : <FieldDescription className="text-xs">{replaced ? `Mengganti ${rupiah(replaced.amount)} di tanggal yang sama.` : sku.costs.length ? "Penjualan sebelum tanggal ini tetap memakai modal lama." : "Penjualan sebelum tanggal ini memakai modal ini sebagai perkiraan."}</FieldDescription>}
        <Button type="submit" className="w-fit" disabled={save.isPending}>{save.isPending ? <Spinner /> : null}Simpan modal</Button>
      </form>
      <div>
        <h3 className="mb-2 text-[13px] font-semibold text-soft-foreground">Riwayat modal</h3>
        {sku.costs.length === 0 ? <p className="text-[13px] text-muted-foreground">Belum ada modal yang dicatat.</p> : (
          <ul className={PANEL_LIST}>
            {sku.costs.map((c, i) => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-1.5 text-[13px]">
                <span className="flex-1">Sejak {dayLabelLong(c.from)}{c.from > today && i < sku.costs.length - 1 ? " (belum berlaku)" : ""}</span>
                <span className="font-medium tabular-nums">{rupiah(c.amount)}</span>
                <RemoveCost path="/api/costs/sku/remove" id={c.id} name={`modal sejak ${dayLabelLong(c.from)}`} title="Hapus modal ini?">
                  {sku.sku}, {rupiah(c.amount)} sejak {dayLabelLong(c.from)}. Laba di laporan dihitung ulang tanpa modal ini.
                </RemoveCost>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
