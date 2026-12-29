import { useState } from "react"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"

import { LoadError } from "@/components/shared/page"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { post, type ChatTemplates } from "@/lib/api"
import { useApi, useWrite } from "@/lib/queries"

const PATH = "/api/chat/templates"
/** The same limits as on the server. */
const MAX = 20
const MAX_LENGTH = 500

/** Ready replies above the reply box. Choosing one only fills the box. */
export function QuickReplies({ disabled, onPick }: { disabled: boolean; onPick: (text: string) => void }) {
  const { data, error, refetch } = useApi<ChatTemplates>(PATH, undefined, 600_000)
  if (error && !data) return <LoadError title="Balasan siap pakai belum bisa dimuat" error={error} retry={() => void refetch()} />
  if (!data) return null
  return (
    <div className="flex items-center gap-2">
      <ul aria-label="Balasan siap pakai" className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none]">
        {data.templates.map((text) => (
          <li key={text} className="shrink-0">
            <Button type="button" variant="outline" size="sm" className="max-w-56 font-normal max-md:h-10" title={text} disabled={disabled} onClick={() => onPick(text)}><span className="truncate">{text}</span></Button>
          </li>
        ))}
      </ul>
      <Editor templates={data.templates} />
    </div>
  )
}

function Editor({ templates }: { templates: string[] }) {
  const [open, setOpen] = useState(false)
  // The numbers keep each box in place while rows are added and removed.
  const [rows, setRows] = useState<Array<{ id: number; text: string }>>([])
  // The list this edit started from; the server refuses to save over another one.
  const [was, setWas] = useState<string[]>([])
  const save = useWrite((list: string[]) => post(PATH, { templates: list, was }), () => setOpen(false))
  const add = () => setRows((now) => [...now, { id: Math.max(-1, ...now.map((r) => r.id)) + 1, text: "" }])
  const tooLong = rows.some((r) => r.text.trim().length > MAX_LENGTH)
  return (
    <Sheet open={open} onOpenChange={(next) => {
      if (next) {
        setWas(templates)
        setRows(templates.map((text, id) => ({ id, text })))
      }
      setOpen(next)
    }}>
      <SheetTrigger asChild>
        <Button type="button" variant="ghost" size={templates.length ? "icon-sm" : "sm"} aria-label="Atur balasan siap pakai" title="Atur balasan siap pakai" className="shrink-0 max-md:h-10">
          <PencilIcon />{templates.length ? null : "Balasan siap pakai"}
        </Button>
      </SheetTrigger>
      {/* A click beside the sheet does not throw edits away. */}
      <SheetContent className="w-full gap-0 sm:max-w-md" onInteractOutside={(e) => { if (JSON.stringify(rows.map((r) => r.text)) !== JSON.stringify(was)) e.preventDefault() }}>
        <SheetHeader><SheetTitle>Balasan siap pakai</SheetTitle><SheetDescription className="sr-only">Tambah, ubah, atau hapus balasan siap pakai</SheetDescription></SheetHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); /* React passes it on to forms around the sheet. */ e.stopPropagation(); if (!tooLong) save.mutate(rows.map((r) => r.text)) }}>
          <ul className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-1">
            {rows.map((row, i) => (
              <li key={row.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Textarea aria-label={`Balasan ${i + 1}`} value={row.text} aria-invalid={row.text.trim().length > MAX_LENGTH || undefined}
                    onChange={(e) => setRows((now) => now.map((r) => (r.id === row.id ? { ...r, text: e.target.value } : r)))} />
                  {row.text.trim().length > MAX_LENGTH ? <p className="mt-1 text-[13px] text-bad">Paling panjang {MAX_LENGTH} huruf.</p> : null}
                </div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Hapus balasan ${i + 1}`} onClick={() => setRows((now) => now.filter((r) => r.id !== row.id))}><Trash2Icon /></Button>
              </li>
            ))}
            <li><Button type="button" variant="outline" disabled={rows.length >= MAX} onClick={add}><PlusIcon /> Tambah balasan</Button></li>
          </ul>
          <SheetFooter><Button type="submit" size="lg" disabled={tooLong || save.isPending}>{save.isPending ? <Spinner /> : null}Simpan</Button></SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  )
}
