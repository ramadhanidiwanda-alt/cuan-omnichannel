// Reads .xlsx and .csv files in the browser, so the file itself never leaves it. No imports: the tests run this in Node.

export type Cell = string | number | null
/** n is the row number as the seller sees it in the file. Empty rows are left out. */
export interface Row { n: number; cells: Cell[] }
export interface Sheet { name: string; rows: Row[] }

export class FileProblem extends Error {}

const MAX_COLUMNS = 500
const MAX_UNPACKED = 200 * 1024 * 1024

export async function readSpreadsheet(bytes: Uint8Array<ArrayBuffer>): Promise<Sheet[]> {
  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b)
  let sheets: Sheet[]
  if (starts(0x50, 0x4b)) sheets = await readXlsx(bytes)
  else {
    const text = decodeText(bytes)
    // Some applications name an old Excel file or a web page .xls.
    if (starts(0xd0, 0xcf, 0x11, 0xe0) || /^\s*<(!doctype|html|table|\?xml)/i.test(text)) {
      throw new FileProblem("Format file ini belum didukung. Buka di Excel atau Google Sheets, simpan sebagai .xlsx atau .csv, lalu pilih lagi.")
    }
    sheets = [{ name: "CSV", rows: parseCsv(text) }]
  }
  const filled = sheets.filter((s) => s.rows.length > 0)
  if (filled.length === 0) throw new FileProblem("File ini kosong.")
  return filled
}

function decodeText(bytes: Uint8Array<ArrayBuffer>): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes)
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("windows-1252").decode(bytes)
  }
}

// ---- CSV --------------------------------------------------------------------

const brokenQuote = (row: number) => new FileProblem(`Tanda kutip di baris ${row} tidak ditutup dengan benar, jadi baris sesudahnya tidak terbaca. Perbaiki barisnya, lalu pilih lagi.`)

export function parseCsv(text: string): Row[] {
  const mark = delimiterOf(text)
  const rows: Row[] = []
  let cells: Cell[] = []
  let value = ""
  let quoted = false
  let n = 1
  const endCell = () => {
    // ="00123" is how some applications keep the zeros of a code.
    const text = value.trim().replace(/^="([^"]*)"$/, "$1").trim()
    cells.push(text === "" ? null : text)
    value = ""
  }
  const endRow = () => {
    endCell()
    if (cells.some((c) => c !== null)) rows.push({ n, cells })
    cells = []
    n++
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') value += c
      else if (text[i + 1] === '"') { value += '"'; i++ }
      else {
        quoted = false
        // Text right after a closing quote means that an earlier quote was never closed, and rows in between are swallowed.
        const next = /^[ ]*(.?)/su.exec(text.slice(i + 1, i + 200))![1]!
        if (next !== "" && next !== mark && next !== "\n" && next !== "\r" && next !== "\t") throw brokenQuote(n)
      }
    } else if (c === '"' && value.trim() === "") { quoted = true; value = "" }
    else if (c === mark) endCell()
    else if (c === "\n") endRow()
    else if (c === "\r") { if (text[i + 1] !== "\n") endRow() }
    else value += c
  }
  // The rest of the file is inside this cell. Reading on would drop those rows without a word.
  if (quoted) throw brokenQuote(n)
  if (value !== "" || cells.length > 0) endRow()
  return rows
}

/**
 * The mark that splits the most of the first lines into the same number of cells. A comma inside names or numbers varies
 * from line to line. Excel in Indonesian writes semicolons.
 */
function delimiterOf(text: string): string {
  const head = text.slice(0, 20_000).replace(/"[^"]*"/g, "").split(/\r\n|\r|\n/).slice(0, 20)
  const score = (mark: string) => {
    const lines = new Map<number, number>()
    for (const line of head) {
      const marks = line.split(mark).length - 1
      if (marks > 0) lines.set(marks, (lines.get(marks) ?? 0) + 1)
    }
    return Math.max(0, ...Array.from(lines, ([marks, times]) => times * 1000 + marks))
  }
  return [",", ";", "\t"].reduce((best, mark) => (score(mark) > score(best) ? mark : best))
}

// ---- XLSX: a zip file with XML in it ----------------------------------------

async function readXlsx(bytes: Uint8Array<ArrayBuffer>): Promise<Sheet[]> {
  const files = zipEntries(bytes)
  const read = async (path: string) => {
    const file = files.get(path)
    return file ? new TextDecoder().decode(await file()) : null
  }
  const workbook = await read("xl/workbook.xml")
  if (workbook === null) throw new FileProblem("File ini bukan file Excel yang bisa dibaca. Simpan sebagai .xlsx atau .csv, lalu pilih lagi.")
  const targets = new Map(tags(await read("xl/_rels/workbook.xml.rels") ?? "", "Relationship").map((t) => [attr(t.attrs, "Id"), attr(t.attrs, "Target") ?? ""]))
  const shared = tags(await read("xl/sharedStrings.xml") ?? "", "si").map((t) => richText(t.inner))

  const sheets: Sheet[] = []
  for (const sheet of tags(workbook, "sheet")) {
    const target = targets.get(relationOf(sheet.attrs))
    const xml = target ? await read(target.startsWith("/") ? target.slice(1) : `xl/${target}`) : null
    if (xml !== null) sheets.push({ name: attr(sheet.attrs, "name") ?? "-", rows: sheetRows(xml, shared) })
  }
  return sheets
}

function sheetRows(xml: string, shared: string[]): Row[] {
  const rows: Row[] = []
  let n = 0
  for (const row of tags(xml, "row")) {
    n = Number(attr(row.attrs, "r")) || n + 1
    const cells: Cell[] = []
    let column = -1
    for (const cell of tags(row.inner, "c")) {
      const letters = /^[A-Z]+/.exec(attr(cell.attrs, "r") ?? "")?.[0]
      column = letters ? [...letters].reduce((sum, l) => sum * 26 + l.charCodeAt(0) - 64, 0) - 1 : column + 1
      if (column >= MAX_COLUMNS) break
      while (cells.length < column) cells.push(null)
      cells[column] = cellValue(cell, shared)
    }
    if (cells.some((c) => c !== null)) rows.push({ n, cells })
  }
  return rows
}

function cellValue(cell: Tag, shared: string[]): Cell {
  const type = attr(cell.attrs, "t")
  const text = (value: string | undefined): Cell => (value === undefined || value.trim() === "" ? null : value.trim())
  if (type === "inlineStr") return text(richText(cell.inner))
  const raw = tags(cell.inner, "v")[0]?.inner
  if (raw === undefined || raw === "" || type === "e") return null
  if (type === "s") return text(shared[Number(raw)])
  if (type === "str" || type === "b" || type === "d") return text(unescapeXml(raw))
  const value = Number(raw)
  // A code this long does not fit in a number: keep the digits, or show that they are already gone.
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) return /^\d+$/.test(raw) ? raw : value.toExponential()
  return Number.isFinite(value) ? value : null
}

interface Tag { attrs: string; inner: string }

/** Elements with this name that are not nested in themselves, with or without a namespace prefix. */
function tags(xml: string, name: string): Tag[] {
  const pattern = new RegExp(`<((?:\\w+:)?)${name}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</\\1${name}\\s*>)`, "g")
  return Array.from(xml.matchAll(pattern), (m) => ({ attrs: m[2] ?? "", inner: m[3] ?? "" }))
}

function attr(attrs: string, name: string): string | undefined {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs)
  return found ? unescapeXml(found[1] ?? found[2] ?? "") : undefined
}

/** r:id, whatever prefix the writer chose. */
function relationOf(attrs: string): string | undefined {
  const name = /\s(\w+:id)\s*=/.exec(attrs)?.[1]
  return name ? attr(attrs, name) : undefined
}

/** Text in several styles comes in parts. Reading aids for Japanese (rPh) are not part of it. */
function richText(xml: string): string {
  return tags(xml.replace(/<((?:\w+:)?)rPh[\s>][\s\S]*?<\/\1rPh>/g, ""), "t").map((t) => unescapeXml(t.inner)).join("")
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" }
function unescapeXml(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (whole, hex?: string, dec?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole
    const code = hex ? parseInt(hex, 16) : Number(dec)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** Reads the list at the end of the zip file. Each file is unpacked only when it is asked for. */
function zipEntries(bytes: Uint8Array<ArrayBuffer>): Map<string, () => Promise<Uint8Array<ArrayBuffer>>> {
  const broken = () => new FileProblem("File Excel ini rusak atau tidak lengkap. Unduh lagi dari aplikasi lama.")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw broken()
  const files = new Map<string, () => Promise<Uint8Array<ArrayBuffer>>>()
  let unpacked = 0
  try {
    let at = view.getUint32(end + 16, true)
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      if (view.getUint32(at, true) !== 0x02014b50) throw broken()
      const method = view.getUint16(at + 10, true)
      const size = view.getUint32(at + 20, true)
      const nameLength = view.getUint16(at + 28, true)
      const start = view.getUint32(at + 42, true)
      unpacked += view.getUint32(at + 24, true)
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)).replaceAll("\\", "/")
      files.set(name, async () => {
        const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true)
        const data = bytes.slice(from, from + size)
        if (method === 0) return data
        if (method !== 8) throw broken()
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
        return new Uint8Array(await new Response(stream).arrayBuffer().catch(() => { throw broken() }))
      })
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    }
  } catch (error) {
    throw error instanceof RangeError ? broken() : error
  }
  if (unpacked > MAX_UNPACKED) throw new FileProblem("File ini terlalu besar. Bagi menjadi beberapa file.")
  return files
}

// ---- which column is what ---------------------------------------------------

export type FileKind = "skus" | "pairs"
export type Column = "sku" | "name" | "quantity" | "buffer" | "cost" | "shop" | "shopSku" | "productId" | "variantId"
export type Columns = Partial<Record<Column, number>>

/** Column titles as sellers and applications write them, best first. A guess only: the seller sees and can change it. */
const TITLES: Record<FileKind, Partial<Record<Column, string[]>>> = {
  skus: {
    sku: ["sku", "kode sku", "merchant sku", "master sku", "sku master", "sku induk", "sku code", "item code", "kode barang", "kode produk", "kode item", "seller sku"],
    name: ["nama barang", "nama produk", "nama item", "nama sku", "nama", "product name", "item name", "sku name", "sku title", "title", "name", "judul"],
    quantity: ["stok tersedia", "stok akhir", "jumlah stok", "stok", "stock", "available stock", "available", "sisa stok", "quantity", "qty", "jumlah"],
    buffer: ["cadangan", "stok cadangan", "stok pengaman", "safety stock", "buffer", "buffer stock"],
    cost: ["harga modal", "modal", "hpp", "harga pokok", "harga beli", "cost price", "cost", "average cost", "purchase price", "buying price", "reference cost price", "reference cost"],
  },
  pairs: {
    sku: ["merchant sku", "master sku", "sku master", "sku induk", "sku gudang", "sku stok", "kode sku", "item code", "kode barang"],
    shopSku: ["sku toko", "store sku", "shop sku", "seller sku", "sku penjual", "sku marketplace", "channel sku", "sku channel"],
    shop: ["nama toko", "store nickname", "store name", "shop name", "toko", "store", "shop", "channel"],
    productId: ["id produk", "product id", "kode produk marketplace", "channel product id"],
    variantId: ["id varian", "id variasi", "variation id", "variant id", "model id", "sku id"],
  },
}

const plain = (cell: Cell | undefined) => String(cell ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

export function guessColumns(header: Cell[], kind: FileKind): Columns {
  const titles = header.map(plain)
  const columns: Columns = {}
  const used = new Set<number>()
  // Exact titles first for every column, then longer ones such as "Stok (Gudang Utama)".
  for (const fits of [(title: string, word: string) => title === word, (title: string, word: string) => title.startsWith(`${word} `)]) {
    for (const [column, words] of Object.entries(TITLES[kind]) as Array<[Column, string[]]>) {
      if (columns[column] !== undefined) continue
      for (const word of words) {
        const index = titles.findIndex((title, i) => !used.has(i) && fits(title, word))
        if (index === -1) continue
        columns[column] = index
        used.add(index)
        break
      }
    }
  }
  return columns
}

/** Exports often start with a report title. The header is the early row in which most columns are recognised. */
export function findHeader(rows: Row[], kind: FileKind): number {
  let best = 0
  let score = 0
  rows.slice(0, 20).forEach((row, i) => {
    const found = Object.keys(guessColumns(row.cells, kind)).length
    if (found > score) { best = i; score = found }
  })
  return best
}
