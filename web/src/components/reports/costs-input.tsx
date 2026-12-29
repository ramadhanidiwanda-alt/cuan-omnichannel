import { useState, type ReactNode } from "react"
import { Trash2Icon } from "lucide-react"

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { InfoTip } from "@/components/shared/info-tip"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { post } from "@/lib/api"
import { useWrite } from "@/lib/queries"

/** Whole rupiah: "12500", "12.500" or "Rp12.500". Anything else ("12,500", "12.50") could mean two things, so it is null and never guessed. */
export function parseRupiah(text: string): number | null {
  const match = /^(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d{1,12})$/i.exec(text.trim())
  const value = match ? Number(match[1]!.replaceAll(".", "")) : Number.NaN
  return Number.isSafeInteger(value) && value <= 999_999_999_999 ? value : null
}
export const RUPIAH_HELP = "Tulis rupiah bulat, misalnya 12500 atau 12.500."

/** "6,5" or "6.5", at most two decimals, 0 to 100. */
export function parsePercent(text: string): number | null {
  const clean = text.trim().replace(/\s*%$/, "")
  if (!/^\d{1,3}([.,]\d{1,2})?$/.test(clean)) return null
  const value = Number(clean.replace(",", "."))
  return value <= 100 ? value : null
}

export const isDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text)

export function RupiahInput(props: React.ComponentProps<typeof InputGroupInput>) {
  return (
    <InputGroup>
      <InputGroupAddon>Rp</InputGroupAddon>
      <InputGroupInput inputMode="numeric" autoComplete="off" maxLength={20} {...props} />
    </InputGroup>
  )
}

/** One of the three parts of the cost page. */
export function CostSection({ id, title, info, children }: { id: string; title: string; /** Behind an (i). */ info?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="@container min-w-0 overflow-hidden rounded-xl border bg-background">
      <div className="flex items-center gap-1 border-b px-4 py-3">
        <h2 id={id} className="font-semibold">{title}</h2>{info ? <InfoTip about={title}>{info}</InfoTip> : null}
      </div>
      {children}
    </section>
  )
}

/** Deletes one written cost, after asking. */
export function RemoveCost({ path, id, name, title, children }: { path: string; id: number; name: string; title: string; children: ReactNode }) {
  const [asking, setAsking] = useState(false)
  const remove = useWrite(() => post(path, { id }))
  return (
    <>
      <Button size="icon-sm" variant="ghost" disabled={remove.isPending} aria-label={`Hapus ${name}`} onClick={() => setAsking(true)}>
        {remove.isPending ? <Spinner /> : <Trash2Icon />}
      </Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{children}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>Hapus</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
