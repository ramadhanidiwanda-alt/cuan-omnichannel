import { useId, useState } from "react"

import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { ApiError } from "@/lib/api"
import { number } from "@/lib/format"
import { FileProblem, findHeader, guessColumns, readSpreadsheet, type Cell, type Column, type Columns, type FileKind, type Row, type Sheet } from "@/lib/spreadsheet"

export interface LoadedFile { name: string; modified: number; sheets: Sheet[]; sheet: number; header: number; columns: Columns }

const MAX_FILE = 20 * 1024 * 1024
const HEADER_CHOICES = 20

const openSheet = (file: Pick<LoadedFile, "name" | "modified" | "sheets">, sheet: number, kind: FileKind): LoadedFile => {
  const rows = file.sheets[sheet]!.rows
  const header = findHeader(rows, kind)
  return { ...file, sheet, header, columns: guessColumns(rows[header]!.cells, kind) }
}

export const headerOf = (file: LoadedFile): Cell[] => file.sheets[file.sheet]!.rows[file.header]?.cells ?? []
export const dataRows = (file: LoadedFile): Row[] => file.sheets[file.sheet]!.rows.slice(file.header + 1)
export function cellAt(row: Row, file: LoadedFile, column: Column): Cell {
  const index = file.columns[column]
  return index === undefined ? null : row.cells[index] ?? null
}

/** Picks a file. It is read in this browser; only the chosen columns go to the server. */
export function FilePicker({ kind, file, onFile, disabled }: { kind: FileKind; file: LoadedFile | null; onFile: (file: LoadedFile | null) => void; disabled: boolean }) {
  const id = useId()
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const read = async (picked: File | undefined) => {
    if (!picked) return
    onFile(null)
    setProblem(null)
    setReading(true)
    try {
      if (picked.size > MAX_FILE) throw new FileProblem("File ini lebih dari 20 MB. Bagi menjadi beberapa file.")
      const sheets = await readSpreadsheet(new Uint8Array(await picked.arrayBuffer()))
      onFile(openSheet({ name: picked.name, modified: picked.lastModified, sheets }, 0, kind))
    } catch (error) {
      setProblem(error instanceof FileProblem ? error.message : "File ini tidak bisa dibaca. Simpan ulang sebagai .xlsx atau .csv, lalu pilih lagi.")
    }
    setReading(false)
  }
  return (
    <Field data-invalid={problem !== null || undefined}>
      <FieldLabel htmlFor={id}>File Excel (.xlsx) atau CSV</FieldLabel>
      <Input
        id={id} type="file" accept=".xlsx,.csv,.txt" className="max-w-md" disabled={disabled || reading} aria-invalid={problem !== null || undefined}
        onChange={(e) => { void read(e.target.files?.[0]) }}
        // Choosing the same file again, after changing it, must count as a new choice.
        onClick={(e) => { e.currentTarget.value = "" }}
      />
      {reading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Membaca file…</p> : null}
      {problem ? <FieldError>{problem}</FieldError> : null}
      {file ? <FieldDescription>{file.name}: {number(dataRows(file).length)} baris data.</FieldDescription> : null}
    </Field>
  )
}

/** help is shown until there is an example from the file; note is always shown. */
export interface ColumnChoice { column: Column; label: string; help?: string; note?: string; required?: boolean }

export function ColumnPicker({ kind, file, choices, onFile, disabled }: { kind: FileKind; file: LoadedFile; choices: ColumnChoice[]; onFile: (file: LoadedFile) => void; disabled: boolean }) {
  const id = useId()
  const header = headerOf(file)
  const rows = file.sheets[file.sheet]!.rows
  const width = Math.max(header.length, ...rows.slice(file.header, file.header + 50).map((r) => r.cells.length))
  const title = (i: number) => String(header[i] ?? "").slice(0, 60) || `Kolom ${i + 1}`
  const example = (column: Column) => {
    const row = dataRows(file).find((r) => cellAt(r, file, column) !== null)
    return row ? String(cellAt(row, file, column)).slice(0, 60) : null
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-4">
        {file.sheets.length > 1 ? (
          <Field className="w-auto">
            <FieldLabel htmlFor={`${id}-sheet`}>Lembar</FieldLabel>
            <NativeSelect id={`${id}-sheet`} disabled={disabled} value={file.sheet} onChange={(e) => onFile(openSheet(file, Number(e.target.value), kind))}>
              {file.sheets.map((s, i) => <NativeSelectOption key={i} value={i}>{s.name}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
        ) : null}
        <Field className="w-auto">
          <FieldLabel htmlFor={`${id}-header`}>Baris judul kolom</FieldLabel>
          <NativeSelect id={`${id}-header`} disabled={disabled} value={file.header}
            onChange={(e) => { const at = Number(e.target.value); onFile({ ...file, header: at, columns: guessColumns(rows[at]!.cells, kind) }) }}>
            {rows.slice(0, HEADER_CHOICES).map((r, i) => (
              <NativeSelectOption key={r.n} value={i}>{`Baris ${r.n}: ${r.cells.filter((c) => c !== null).slice(0, 3).join(", ").slice(0, 50)}`}</NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {choices.map(({ column, label, help, note, required }) => {
          const sample = example(column)
          return (
            <Field key={column}>
              <FieldLabel htmlFor={`${id}-${column}`}>{label}{required ? null : <span className="font-normal text-muted-foreground"> (opsional)</span>}</FieldLabel>
              <div className="*:w-full">
                <NativeSelect id={`${id}-${column}`} disabled={disabled} value={file.columns[column] ?? ""}
                  onChange={(e) => onFile({ ...file, columns: { ...file.columns, [column]: e.target.value === "" ? undefined : Number(e.target.value) } })}>
                  <NativeSelectOption value="">{required ? "Pilih kolom" : "Tidak ada"}</NativeSelectOption>
                  {Array.from({ length: width }, (_, i) => <NativeSelectOption key={i} value={i}>{title(i)}</NativeSelectOption>)}
                </NativeSelect>
              </div>
              {note ? <FieldDescription>{note}</FieldDescription> : null}
              <FieldDescription className="break-words">{sample !== null ? `Contoh: ${sample}` : help ?? (file.columns[column] === undefined ? "" : "Kolom ini kosong.")}</FieldDescription>
            </Field>
          )
        })}
      </div>
    </div>
  )
}

/** A check saves nothing, so a lost answer leaves nothing uncertain. */
export function checkProblem(error: Error): { message: string } {
  return error instanceof ApiError && error.status === 0 ? { message: "Server dashboard tidak bisa dihubungi. Belum ada yang disimpan. Coba lagi." } : error
}

/** Only the start of a long product name is kept, so the rest is not sent. */
export const shortText = (cell: Cell): Cell => (typeof cell === "string" ? cell.slice(0, 120) : cell)

export function Step({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border bg-background p-4 md:p-5">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {children}
    </section>
  )
}

/** Long results are shown in parts, so a big file does not freeze the page. */
export function useMore(total: number, step = 100): { shown: number; more: React.ReactNode } {
  const [shown, setShown] = useState(step)
  return {
    shown,
    more: total > shown ? <Button variant="outline" size="sm" onClick={() => setShown(shown + step)}>Tampilkan lagi ({number(total - shown)} baris)</Button> : null,
  }
}
