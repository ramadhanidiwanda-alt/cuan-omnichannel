import { useId, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { CircleCheckIcon } from "lucide-react"
import { Link } from "react-router"

import { cellAt, checkProblem, ColumnPicker, dataRows, FilePicker, Step, useMore, type ColumnChoice, type LoadedFile } from "@/components/import/file-step"
import { variantTitle } from "@/components/products/sku"
import { LoadError } from "@/components/shared/page"
import { CELL } from "@/components/shared/workspace"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { post, type ImportPair, type ImportPairPlan, type Shop } from "@/lib/api"
import { number, PLATFORM, shopKey, shopName } from "@/lib/format"
import { useWrite } from "@/lib/queries"

const COLUMNS: ColumnChoice[] = [
  { column: "sku", label: "SKU stok (SKU induk)", required: true, help: "SKU yang stoknya sudah ada di sini." },
  { column: "shopSku", label: "SKU di toko", help: "SKU yang tertulis di marketplace." },
  { column: "shop", label: "Nama toko", help: "Tanpa kolom ini, SKU dicari di semua toko." },
  { column: "productId", label: "ID produk", help: "ID produk dari marketplace." },
  { column: "variantId", label: "ID varian", help: "ID varian dari marketplace." },
]
const ALL = "semua"
const SKIP = "lewati"
const pairKey = (p: ImportPair) => `${shopKey(p)}|${p.productId}|${p.variantId}`

export function PairImport({ shops, sendOn }: { shops: Shop[]; sendOn: boolean }) {
  const id = useId()
  const [file, setFile] = useState<LoadedFile | null>(null)
  /** Shop name in the file to a shop here. A name without a choice has not been decided. */
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [off, setOff] = useState<ReadonlySet<string>>(new Set())
  const [saved, setSaved] = useState<string | null>(null)

  const nameIn = (r: ReturnType<typeof dataRows>[number], f: LoadedFile) => String(cellAt(r, f, "shop") ?? "")
  const names = file && file.columns.shop !== undefined ? [...new Set(dataRows(file).map((r) => nameIn(r, file)))] : []
  const targetOf = (name: string) => chosen[name] ?? (() => {
    const same = shops.filter((s) => s.name !== null && s.name.trim().toLowerCase() === name.trim().toLowerCase())
    return same.length === 1 ? shopKey(same[0]!) : ""
  })()

  const check = useMutation({
    mutationFn: () => post<ImportPairPlan>("/api/import/pairs/check", {
      rows: dataRows(file!).flatMap((r) => {
        const target = names.length ? targetOf(nameIn(r, file!)) : ALL
        if (target === SKIP) return []
        const shop = shops.find((s) => shopKey(s) === target)
        return [{
          row: r.n, sku: cellAt(r, file!, "sku"), shopSku: cellAt(r, file!, "shopSku"), productId: cellAt(r, file!, "productId"), variantId: cellAt(r, file!, "variantId"),
          ...(shop ? { platform: shop.platform, shopId: shop.shopId } : {}),
        }]
      }),
    }),
    retry: false,
    onSuccess: () => setOff(new Set()),
  })
  const plan = check.data
  const picked = plan?.pairs.filter((p) => !off.has(pairKey(p))) ?? []
  const save = useWrite(
    () => post("/api/import/pairs", { pairs: picked.map(({ platform, shopId, productId, variantId, skuId }) => ({ platform, shopId, productId, variantId, skuId })) }),
    (answer) => { setSaved(answer.message); setFile(null); check.reset() },
  )
  const busy = check.isPending || save.isPending
  const change = (next: LoadedFile | null) => {
    if (!next || next.name !== file?.name) setChosen({})
    setFile(next)
    setSaved(null)
    check.reset()
  }
  const ready = file !== null && file.columns.sku !== undefined && (file.columns.shopSku !== undefined || file.columns.productId !== undefined)
    && names.length <= MAX_NAMES && names.every((n) => targetOf(n) !== "")

  return (
    <>
      {saved ? (
        <Alert role="status">
          <CircleCheckIcon className="text-ok" />
          <AlertTitle>{saved}</AlertTitle>
          <AlertDescription>
            <p>{sendOn ? "Stok baru sedang dikirim ke toko. Hasilnya ada di Sinkronisasi." : "Stok di toko belum berubah, karena Kirim perubahan ke toko masih mati."}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="text-foreground" asChild><Link to="/stok">Lihat stok</Link></Button>
              <Button size="sm" variant="outline" className="text-foreground" asChild><Link to="/sinkronisasi">Buka Sinkronisasi</Link></Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}
      <Step title="1. Pilih file">
        <p className="text-sm text-muted-foreground">
          Perlu hanya kalau SKU di toko berbeda dengan SKU stok. Yang SKU-nya sama sudah disarankan otomatis di halaman <Link className="font-medium text-foreground underline" to="/stok">Stok</Link>.
        </p>
        <FilePicker kind="pairs" file={file} onFile={change} disabled={busy} />
      </Step>
      {file ? (
        <Step title="2. Cocokkan kolom">
          <ColumnPicker kind="pairs" file={file} choices={COLUMNS} onFile={change} disabled={busy} />
          {names.length > MAX_NAMES ? (
            <p role="alert" className="text-sm text-destructive">Kolom Nama toko berisi {number(names.length)} nama berbeda. Periksa apakah kolomnya benar.</p>
          ) : names.length ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {names.map((name, i) => (
                <Field key={name}>
                  <FieldLabel htmlFor={`${id}-shop-${i}`} className="break-all">Toko "{name || "kosong"}" di file</FieldLabel>
                  <div className="*:w-full">
                    <NativeSelect id={`${id}-shop-${i}`} disabled={busy} value={targetOf(name)} onChange={(e) => { setChosen({ ...chosen, [name]: e.target.value }); check.reset() }}>
                      <NativeSelectOption value="" disabled>Pilih toko di sini</NativeSelectOption>
                      {shops.filter((s) => s.caps.includes("products")).map((s) => (
                        <NativeSelectOption key={shopKey(s)} value={shopKey(s)}>{s.name ? `${s.name} (${PLATFORM[s.platform]})` : shopName(s)}</NativeSelectOption>
                      ))}
                      <NativeSelectOption value={ALL}>Cari di semua toko</NativeSelectOption>
                      <NativeSelectOption value={SKIP}>Lewati</NativeSelectOption>
                    </NativeSelect>
                  </div>
                </Field>
              ))}
            </div>
          ) : null}
          <Button disabled={!ready || busy} onClick={() => check.mutate()}>{check.isPending ? <Spinner /> : null}Periksa</Button>
        </Step>
      ) : null}
      {check.error ? <LoadError title="File belum bisa diperiksa" error={checkProblem(check.error)} /> : null}
      {file && plan ? (
        <Step title="3. Periksa hasil">
          <p className="text-sm">
            <strong className="font-semibold">{number(plan.pairs.length)} pasangan ditemukan.</strong>
            {plan.already ? ` ${number(plan.already)} baris sudah dipasangkan sebelumnya.` : ""}
            {plan.problems.length ? ` ${number(plan.problems.length)} masalah, lihat di bawah.` : ""}
          </p>
          {plan.pairs.length ? (
            <PairRows key={check.submittedAt} pairs={plan.pairs} shops={shops} off={off} disabled={busy} onOff={setOff} />
          ) : null}
          {plan.problems.length ? <Problems key={`p${check.submittedAt}`} problems={plan.problems} /> : null}
          {plan.pairs.length ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {sendOn ? "Kirim perubahan ke toko sedang menyala: setelah disimpan, stok dari sini langsung mengganti stok di toko." : "Mode uji: pasangan disimpan, stok toko belum diubah."}
              </p>
              <Button size="lg" disabled={busy || picked.length === 0} onClick={() => save.mutate()}>{save.isPending ? <Spinner /> : null}Pasangkan {number(picked.length)} produk</Button>
            </div>
          ) : null}
        </Step>
      ) : null}
    </>
  )
}

const MAX_NAMES = 50

function PairRows({ pairs, shops, off, disabled, onOff }: { pairs: ImportPair[]; shops: Shop[]; off: ReadonlySet<string>; disabled: boolean; onOff: (off: ReadonlySet<string>) => void }) {
  const { shown, more } = useMore(pairs.length)
  const toggle = (key: string, on: boolean) => { const next = new Set(off); if (on) next.delete(key); else next.add(key); onOff(next) }
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <Checkbox aria-label="Pilih semua pasangan" disabled={disabled} checked={off.size === 0 ? true : off.size === pairs.length ? false : "indeterminate"}
                onCheckedChange={(on) => onOff(on === true ? new Set() : new Set(pairs.map(pairKey)))} />
            </TableHead>
            <TableHead>Produk di toko</TableHead><TableHead>SKU stok</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {pairs.slice(0, shown).map((p) => (
            <TableRow key={pairKey(p)}>
              <TableCell className={CELL}><Checkbox aria-label={`Pasangkan ${variantTitle(p)} ke ${p.sku}`} disabled={disabled} checked={!off.has(pairKey(p))} onCheckedChange={(on) => toggle(pairKey(p), on === true)} /></TableCell>
              <TableCell className={`${CELL} min-w-44`}>
                <span className="font-medium break-words">{variantTitle(p)}</span>
                <span className="block text-xs text-muted-foreground">{shopName(shops.find((s) => shopKey(s) === shopKey(p)) ?? p)} · {p.variantSku ? `SKU ${p.variantSku}` : "tanpa SKU"}</span>
              </TableCell>
              <TableCell className={`${CELL} font-semibold break-all`}>{p.sku}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {more ? <div className="border-t p-3">{more}</div> : null}
    </div>
  )
}

function Problems({ problems }: { problems: ImportPairPlan["problems"] }) {
  const { shown, more } = useMore(problems.length)
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Tidak dipasangkan</h3>
      <ul className="divide-y rounded-lg border text-sm">
        {problems.slice(0, shown).map((p, i) => (
          <li key={i} className="px-3 py-2"><span className="font-medium break-all">Baris {p.row}: {p.label}</span><span className="block text-xs text-muted-foreground">{p.note}</span></li>
        ))}
      </ul>
      {more}
    </section>
  )
}
