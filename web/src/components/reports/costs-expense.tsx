import { useState } from "react"
import { ReceiptIcon } from "lucide-react"

import { CostSection, isDate, parseRupiah, RemoveCost, RUPIAH_HELP, RupiahInput } from "@/components/reports/costs-input"
import { EmptyState } from "@/components/shared/page"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"
import { dayLabelLong, rupiah, shopKey, shopName } from "@/lib/format"
import { useWrite } from "@/lib/queries"
import type { CostsData, ExpenseCategory } from "@/lib/reports"

export const EXPENSE: Record<ExpenseCategory, string> = {
  ads: "Iklan", packaging: "Kemasan", salary: "Gaji", rent: "Sewa", shipping: "Ongkos kirim", other: "Lainnya",
}
const CATEGORIES = Object.keys(EXPENSE) as ExpenseCategory[]

export function Expenses({ data }: { data: CostsData }) {
  const names = new Map(data.fees.map((s) => [shopKey(s), shopName(s)]))
  return (
    <CostSection id="biaya-lain" title="Biaya lain" description="Biaya usaha di luar modal barang dan potongan platform, misalnya iklan, kemasan atau gaji.">
      <ExpenseForm data={data} />
      {data.expenses.length === 0 ? (
        <EmptyState icon={ReceiptIcon} title="Belum ada biaya yang dicatat">Biaya yang dicatat di sini mengurangi laba di laporan Keuangan.</EmptyState>
      ) : (
        <ul className="divide-y border-t">
          {data.expenses.map((e) => (
            <li key={e.id} className="flex items-start gap-3 px-4 py-2.5 text-[13.5px]">
              <div className="min-w-0 flex-1">
                <span className="font-medium">{EXPENSE[e.category]}</span>
                {e.note ? <span className="break-words"> · {e.note}</span> : null}
                <span className="block text-xs break-words text-muted-foreground">
                  {dayLabelLong(e.date)} · {e.shop ? names.get(shopKey(e.shop)) ?? shopName(e.shop) : "Seluruh usaha"}
                </span>
              </div>
              <span className="pt-0.5 font-semibold tabular-nums">{rupiah(e.amount)}</span>
              <RemoveCost path="/api/costs/expense/remove" id={e.id} name={`${EXPENSE[e.category]} ${dayLabelLong(e.date)}`} title="Hapus biaya ini?">
                {EXPENSE[e.category]}, {rupiah(e.amount)}, {dayLabelLong(e.date)}. Laba di laporan dihitung ulang tanpa biaya ini.
              </RemoveCost>
            </li>
          ))}
        </ul>
      )}
      {data.expenses.length >= 200 ? <p className="border-t px-4 py-2 text-xs text-muted-foreground">Yang tampil 200 catatan terbaru. Yang lebih lama tetap dihitung di laporan.</p> : null}
    </CostSection>
  )
}

function ExpenseForm({ data }: { data: CostsData }) {
  const [date, setDate] = useState(data.today)
  const [category, setCategory] = useState<ExpenseCategory>("ads")
  const [text, setText] = useState("")
  const [note, setNote] = useState("")
  const [shop, setShop] = useState("")
  const [tried, setTried] = useState(false)
  const amount = parseRupiah(text)
  const problem = !isDate(date) ? "Pilih tanggalnya." : amount === null ? RUPIAH_HELP : amount === 0 ? "Jumlah harus lebih dari 0." : null
  const save = useWrite(
    () => {
      const target = data.fees.find((s) => shopKey(s) === shop)
      return post("/api/costs/expense", { date, category, amount, note: note.trim(), platform: target?.platform ?? "", shopId: target?.shopId ?? "" })
    },
    // Date, category and shop stay: bills are often written down several at a time.
    () => { setText(""); setNote(""); setTried(false) },
  )
  return (
    <form className="grid gap-3 px-4 py-3" onSubmit={(e) => { e.preventDefault(); setTried(true); if (!problem && !save.isPending) save.mutate() }}>
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-6">
        <Field>
          <FieldLabel htmlFor="expense-date">Tanggal</FieldLabel>
          <Input id="expense-date" type="date" value={date} aria-invalid={tried && !isDate(date)} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="expense-category">Kategori</FieldLabel>
          <NativeSelect id="expense-category" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)}>
            {CATEGORIES.map((c) => <NativeSelectOption key={c} value={c}>{EXPENSE[c]}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
        <Field className="@2xl:col-span-2">
          <FieldLabel htmlFor="expense-amount">Jumlah</FieldLabel>
          <RupiahInput id="expense-amount" placeholder="150.000" value={text} aria-invalid={tried && !amount} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field className="@2xl:col-span-2">
          <FieldLabel htmlFor="expense-shop">Toko</FieldLabel>
          <NativeSelect id="expense-shop" value={shop} onChange={(e) => setShop(e.target.value)}>
            <NativeSelectOption value="">Seluruh usaha</NativeSelectOption>
            {data.fees.map((s) => <NativeSelectOption key={shopKey(s)} value={shopKey(s)}>{shopName(s)}</NativeSelectOption>)}
          </NativeSelect>
        </Field>
        <Field className="col-span-2 @2xl:col-span-6">
          <FieldLabel htmlFor="expense-note">Catatan (boleh kosong)</FieldLabel>
          <Input id="expense-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {shop === "" && data.fees.some((s) => s.platform === "shopee") && data.fees.some((s) => s.platform !== "shopee") ? (
        <p className="text-[13px] text-muted-foreground">
          Laporan Shopee selalu terpisah dari platform lain, jadi biaya seluruh usaha hanya disebut di sana dan tidak mengurangi laba. Pilih toko supaya biayanya ikut dihitung.
        </p>
      ) : null}
      {tried && problem ? <FieldError>{problem}</FieldError> : null}
      <Button type="submit" className="w-fit" disabled={save.isPending}>{save.isPending ? <Spinner /> : null}Catat biaya</Button>
    </form>
  )
}
