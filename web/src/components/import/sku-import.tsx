import { useId, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react"
import { Link } from "react-router"

import { cellAt, checkProblem, ColumnPicker, dataRows, FilePicker, shortText, Step, useMore, type ColumnChoice, type LoadedFile } from "@/components/import/file-step"
import { ToneBadge, type Tone } from "@/components/shared/badges"
import { Choice } from "@/components/shared/controls"
import { LoadError } from "@/components/shared/page"
import { CELL, FilterTabs } from "@/components/shared/workspace"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { post, type ImportSkuPlan, type ImportSkuRow, type Shop } from "@/lib/api"
import { number, rupiah, shopKey, shopName } from "@/lib/format"
import { useWrite } from "@/lib/queries"

const COLUMNS: ColumnChoice[] = [
  { column: "sku", label: "SKU", required: true },
  { column: "name", label: "Nama barang", help: "Tanpa nama, SKU dipakai sebagai nama." },
  { column: "quantity", label: "Stok", note: "Pilih stok tersedia, yang sudah dikurangi pesanan belum dikirim. Bukan stok fisik.", help: "Wajib untuk membuat SKU baru." },
  { column: "buffer", label: "Cadangan", help: "Stok yang tidak ikut dijual." },
  { column: "cost", label: "Harga modal", help: "Per barang, dalam rupiah. Angka 0 dianggap belum diisi." },
]
const RESULT: Record<ImportSkuRow["result"], [label: string, tone: Tone]> = {
  create: ["SKU baru", "ok"], cost: ["Tambah modal", "info"], same: ["Sudah ada", "neutral"], error: ["Tidak diimpor", "bad"],
}
type View = "semua" | ImportSkuRow["result"]
type Duplicates = "sum" | "first" | null

const WIB = 7 * 3_600_000
/** For a datetime-local field, which has no time zone: always WIB here. */
const toWib = (ms: number) => new Date(ms + WIB).toISOString().slice(0, 16)
const fromWib = (text: string) => { const ms = Date.parse(`${text}:00Z`) - WIB; return Number.isNaN(ms) ? null : new Date(ms).toISOString() }

export function SkuImport({ shops, onNext }: { shops: Shop[]; onNext: () => void }) {
  const id = useId()
  const [file, setFile] = useState<LoadedFile | null>(null)
  const [at, setAt] = useState("")
  /** The file's own time to the second. The field shows minutes only, so it counts once the seller changes it. */
  const [exact, setExact] = useState<number | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  /** A result with the exact data it was made from. Saving sends that data, so nothing else can be saved than what is shown. */
  const [checked, setChecked] = useState<{ plan: ImportSkuPlan; sent: ReturnType<typeof body> } | null>(null)

  const countedAt = exact !== null ? new Date(exact).toISOString() : fromWib(at)
  const body = (choice: Duplicates) => ({
    countedAt, ...(choice ? { duplicates: choice } : {}),
    rows: file ? dataRows(file).map((r) => ({
      row: r.n, sku: cellAt(r, file, "sku"), name: shortText(cellAt(r, file, "name")), quantity: cellAt(r, file, "quantity"),
      buffer: cellAt(r, file, "buffer"), cost: cellAt(r, file, "cost"),
    })) : [],
  })
  const check = useMutation({
    mutationFn: async (choice: Duplicates) => {
      const sent = body(choice)
      return { plan: await post<ImportSkuPlan>("/api/import/skus/check", sent), sent }
    },
    retry: false,
    onSuccess: setChecked,
  })
  const save = useWrite(() => post("/api/import/skus", checked?.sent), (answer) => { setSaved(answer.message); setFile(null); forget() })
  const busy = check.isPending || save.isPending

  // Whatever was checked no longer holds after a change.
  const forget = () => { setChecked(null); check.reset() }
  const change = (next: LoadedFile | null) => {
    // Another file, not another column of the same one.
    if (next && next.sheets !== file?.sheets) {
      const time = Math.min(next.modified, Date.now())
      setExact(time)
      setAt(toWib(time))
    }
    setFile(next)
    setSaved(null)
    forget()
    save.reset()
  }
  const ready = file !== null && file.columns.sku !== undefined && (file.columns.quantity !== undefined || file.columns.cost !== undefined) && countedAt !== null
  const plan = checked?.plan
  // While a choice is being checked it is shown as chosen; if that fails, the last checked one comes back.
  const duplicates: Duplicates = (check.isPending ? check.variables : null) ?? checked?.sent.duplicates ?? null
  const toSave = plan ? plan.counts.create + plan.counts.cost : 0

  return (
    <>
      {saved ? (
        <Alert role="status">
          <CircleCheckIcon className="text-ok" />
          <AlertTitle>{saved}</AlertTitle>
          <AlertDescription>
            <p>Lanjutkan dengan memasangkan SKU ke produk toko. Stok di toko belum berubah. Kalau angka stok perlu dikoreksi, lakukan sesudah dipasangkan.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" className="text-primary-foreground" onClick={onNext}>Pasangkan produk</Button>
              <Button size="sm" variant="outline" className="text-foreground" asChild><Link to="/stok">Lihat stok</Link></Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}
      <Step title="1. Pilih file">
        <FilePicker kind="skus" file={file} onFile={change} disabled={busy} />
      </Step>
      {file ? (
        <Step title="2. Cocokkan kolom">
          <ColumnPicker kind="skus" file={file} choices={COLUMNS} onFile={change} disabled={busy} />
          <Field>
            <FieldLabel htmlFor={`${id}-at`}>Kapan file ini diekspor dari aplikasi lama? (WIB)</FieldLabel>
            <Input id={`${id}-at`} type="datetime-local" className="max-w-60" value={at} max={toWib(Date.now())} disabled={busy} onChange={(e) => { setAt(e.target.value); setExact(null); forget() }} />
            <FieldDescription>
              Terisi dari waktu file terakhir disimpan. Kalau file sempat disimpan ulang atau baru diunduh belakangan, ganti dengan waktu ekspornya.
              Pesanan sebelum waktu ini dianggap sudah mengurangi stok di file. Pesanan sesudahnya mengurangi stok di sini.
            </FieldDescription>
          </Field>
          <Button disabled={!ready || busy} onClick={() => { forget(); check.mutate(null) }}>{check.isPending ? <Spinner /> : null}Periksa</Button>
        </Step>
      ) : null}
      {check.error ? <LoadError title="File belum bisa diperiksa" error={checkProblem(check.error)} /> : null}
      {file && plan ? (
        <Step title="3. Periksa hasil">
          {plan.gaps.length && plan.counts.create ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>File ini dibuat sebelum toko tersambung</AlertTitle>
              <AlertDescription>
                Pesanan di antara keduanya tidak mengurangi stok, jadi stok bisa terlalu banyak. Ekspor ulang file dari aplikasi lama setelah semua
                toko tersambung. Toko: {plan.gaps.map((g) => shopName(shops.find((s) => shopKey(s) === shopKey(g)) ?? g)).join(", ")}.
              </AlertDescription>
            </Alert>
          ) : null}
          {shops.length === 0 && plan.counts.create ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>Belum ada toko yang tersambung</AlertTitle>
              <AlertDescription>Pesanan yang masuk sebelum toko tersambung tidak mengurangi stok ini. Sambungkan toko dulu, lalu ekspor file yang baru.</AlertDescription>
            </Alert>
          ) : null}
          {plan.unclearStock ? (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>Periksa angka stoknya</AlertTitle>
              <AlertDescription>Semua stok di file ditulis dengan tiga angka di belakang tanda titik atau koma, dan dibaca sebagai ribuan: 5.000 berarti lima ribu. Kalau maksudnya 5, ubah dulu format kolomnya di Excel menjadi angka tanpa desimal.</AlertDescription>
            </Alert>
          ) : null}
          {plan.duplicates ? (
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-sm font-medium">{number(plan.duplicates)} SKU ada di beberapa baris. Apa artinya?</legend>
              <RadioGroup value={duplicates ?? ""} onValueChange={(v) => { check.mutate(v === "sum" ? "sum" : "first") }}>
                <Choice value="sum">Stok per gudang: jumlahkan</Choice>
                <Choice value="first">Baris ganda: pakai baris pertama saja</Choice>
              </RadioGroup>
            </fieldset>
          ) : null}
          <SkuResult key={check.submittedAt} plan={plan} />
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" disabled={busy || toSave === 0 || (plan.duplicates > 0 && duplicates === null)} onClick={() => save.mutate()}>
              {save.isPending ? <Spinner /> : null}{toSave ? `Simpan ${number(toSave)} SKU` : "Tidak ada yang baru"}
            </Button>
            {plan.duplicates > 0 && duplicates === null ? <p className="text-sm text-muted-foreground">Pilih dulu arti baris ganda di atas.</p> : null}
          </div>
        </Step>
      ) : null}
    </>
  )
}

function SkuResult({ plan }: { plan: ImportSkuPlan }) {
  const [view, setView] = useState<View>("semua")
  const rows = view === "semua" ? plan.rows : plan.rows.filter((r) => r.result === view)
  return (
    <div className="overflow-hidden rounded-lg border">
      <FilterTabs label="Saring hasil" value={view} onChange={setView} tabs={[
        { value: "semua", label: "Semua", count: plan.rows.length },
        ...(Object.keys(RESULT) as Array<ImportSkuRow["result"]>).filter((r) => plan.counts[r]).map((r) => ({ value: r as View, label: RESULT[r][0], count: plan.counts[r] })),
      ]} />
      <SkuRows key={view} rows={rows} />
    </div>
  )
}

function SkuRows({ rows }: { rows: ImportSkuRow[] }) {
  const { shown, more } = useMore(rows.length)
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow><TableHead>Baris</TableHead><TableHead>SKU</TableHead><TableHead className="text-right">Stok</TableHead><TableHead className="text-right">Modal</TableHead><TableHead className="max-md:hidden">Hasil</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {rows.slice(0, shown).map((r) => (
            <TableRow key={r.row}>
              <TableCell className={`${CELL} text-muted-foreground tabular-nums`}>{r.row}</TableCell>
              <TableCell className={`${CELL} min-w-36`}>
                <span className="font-semibold break-all">{r.sku || "-"}</span>
                {r.name && r.name !== r.sku ? <span className="block text-xs break-words text-muted-foreground">{r.name}</span> : null}
                {/* On a phone the last column would be out of sight, and it says why a row is left out. */}
                <span className="mt-1 block md:hidden"><Result row={r} /></span>
              </TableCell>
              <TableCell className={`${CELL} text-right tabular-nums`}>
                {r.quantity === null ? "-" : number(r.quantity)}
                {r.buffer ? <span className="block text-xs text-muted-foreground">cadangan {number(r.buffer)}</span> : null}
              </TableCell>
              <TableCell className={`${CELL} text-right tabular-nums`}>{r.cost === null ? "-" : rupiah(r.cost)}</TableCell>
              <TableCell className={`${CELL} min-w-40 max-md:hidden`}><Result row={r} /></TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more ? <div className="border-t p-3">{more}</div> : null}
    </>
  )
}

function Result({ row }: { row: ImportSkuRow }) {
  return (
    <>
      <ToneBadge tone={RESULT[row.result][1]}>{RESULT[row.result][0]}</ToneBadge>
      {row.note ? <span className="mt-1 block text-xs text-muted-foreground">{row.note}</span> : null}
    </>
  )
}
