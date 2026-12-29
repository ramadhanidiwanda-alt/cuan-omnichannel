import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FileProblem, findHeader, guessColumns, parseCsv, readSpreadsheet } from '../web/src/lib/spreadsheet.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text)) as Uint8Array<ArrayBuffer>;

/** A zip file with the given texts, as spreadsheet programs write it. */
function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const bodies: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(Buffer.byteLength(text), 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    bodies.push(local, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...bodies, ...list, end]));
}

test('csv: semicolons, quotes, a line break inside a cell and empty rows', () => {
  const rows = parseCsv('SKU;Nama;Stok\r\n\r\nA-1;"Kaos ""Polos""; hitam\nM";12\r\n;;\r\nB-2;Topi;3');
  assert.deepEqual(rows, [
    { n: 1, cells: ['SKU', 'Nama', 'Stok'] },
    { n: 3, cells: ['A-1', 'Kaos "Polos"; hitam\nM', '12'] },
    { n: 5, cells: ['B-2', 'Topi', '3'] },
  ]);
  assert.deepEqual(parseCsv('SKU;Nama\nA;Kaos, hitam, M, katun\nB;Topi, merah')[1]?.cells, ['A', 'Kaos, hitam, M, katun'], 'commas inside names do not split');
  assert.deepEqual(parseCsv('SKU,Stok\n="00123",5\n"=""0045""",6').map((r) => r.cells[0]), ['SKU', '00123', '0045']);
  assert.throws(() => parseCsv('SKU;Nama\nB;"Papan 5;4\nC;Topi;9'), FileProblem, 'an open quote must not swallow the rows below it');
  assert.throws(() => parseCsv('SKU;Nama;Stok\nB;"Papan 5;4\nC;"Topi";9'), FileProblem, 'also when a later quote closes it');
  assert.deepEqual(parseCsv('A;"Papan ""5"" cm" ;4\r\n"B";"x"').map((r) => r.cells), [['A', 'Papan "5" cm', '4'], ['B', 'x']]);
  assert.deepEqual(parseCsv('a\tb\n1,5\t2')[1]?.cells, ['1,5', '2'], 'tabs win over a decimal comma');
});

test('csv: a byte order mark and an old Windows encoding are read as text', async () => {
  assert.deepEqual((await readSpreadsheet(bytes('\uFEFFSKU,Stok\nA,1')))[0]?.rows[0]?.cells, ['SKU', 'Stok']);
  const old = new Uint8Array([0x53, 0x4b, 0x55, 0x0a, 0x43, 0x61, 0x66, 0xe9]);
  assert.deepEqual((await readSpreadsheet(old))[0]?.rows[1]?.cells, ['Café']);
});

test('xlsx: shared, styled and inline text, numbers, gaps and several sheets', async () => {
  const file = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Kosong" sheetId="7" r:id="rId1"/><sheet name="Stok &amp; harga" sheetId="1" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Target="/xl/worksheets/sheet2.xml" Id="rId2"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>SKU</t></si><si><r><t xml:space="preserve">Kaos </t></r><r><t>&lt;M&gt;</t></r><rPh sb="0"><t>x</t></rPh></si><si/></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><cols><col min="1"/></cols><sheetData/></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><cols><col min="1" max="2"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Stok</t></is></c></row>'
      + '<row r="2"/><row r="4"><c r="A4" s="3"/><c r="B4" t="s"><v>1</v></c><c r="C4"><f>1+1</f><v>345.678</v></c><c r="D4" t="e"><v>#N/A</v></c><c r="AA4" t="str"><v>akhir</v></c></row></sheetData></worksheet>',
  });
  const sheets = await readSpreadsheet(file);
  assert.deepEqual(sheets.map((s) => s.name), ['Stok & harga'], 'an empty sheet is left out');
  assert.deepEqual(sheets[0]!.rows[0], { n: 1, cells: ['SKU', null, 'Stok'] });
  const row = sheets[0]!.rows[1]!;
  assert.equal(row.n, 4);
  assert.deepEqual(row.cells.slice(0, 4), [null, 'Kaos <M>', 345.678, null]);
  assert.equal(row.cells[26], 'akhir');
});

test('xlsx: a namespace prefix on every element is read too', async () => {
  const file = zip({
    'xl/workbook.xml': '<x:workbook><x:sheets><x:sheet name="A" sheetId="1" rel:id="R1" /></x:sheets></x:workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="R1" Target="worksheets/a.xml" /></Relationships>',
    'xl/worksheets/a.xml': '<x:worksheet><x:sheetData><x:row><x:c><x:v>8991234567890</x:v></x:c><x:c t="str"><x:v>b</x:v></x:c></x:row></x:sheetData></x:worksheet>',
  });
  assert.deepEqual((await readSpreadsheet(file))[0]?.rows, [{ n: 1, cells: [8991234567890, 'b'] }]);
});

test('xlsx: long codes keep every digit, and codes already cut by Excel stay recognisable', async () => {
  const file = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="A" sheetId="1" r:id="R1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="R1" Target="worksheets/a.xml"/></Relationships>',
    'xl/worksheets/a.xml': '<worksheet><sheetData><row><c><v>1729382256910270464</v></c><c><v>1729382256910270465</v></c><c><v>1.72938225691027E18</v></c><c><v>1.2E3</v></c></row></sheetData></worksheet>',
  });
  assert.deepEqual((await readSpreadsheet(file))[0]?.rows[0]?.cells, ['1729382256910270464', '1729382256910270465', '1.72938225691027e+18', 1200]);
});

test('files that cannot be read say so instead of giving wrong rows', async () => {
  const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1]);
  const good = zip({ 'xl/workbook.xml': '<workbook/>' });
  for (const file of [old, bytes('<html><table></table></html>'), bytes(''), bytes('\n\n'), zip({ 'word/document.xml': '<w/>' }), good.slice(0, 40), bytes('PK rusak')]) {
    await assert.rejects(readSpreadsheet(file), FileProblem);
  }
});

test('columns are recognised below a report title, and each is used once', () => {
  const rows = parseCsv('Laporan Stok,,,\nGudang Utama,,,\nKode Barang,Nama Barang,Stok (Gudang Utama),Harga Beli\nA,B,1,2');
  const at = findHeader(rows, 'skus');
  assert.equal(at, 2);
  assert.deepEqual(guessColumns(rows[at]!.cells, 'skus'), { sku: 0, name: 1, quantity: 2, cost: 3 });
  assert.deepEqual(guessColumns(['Store Nickname', 'Store SKU', 'Merchant SKU'], 'pairs'), { sku: 2, shopSku: 1, shop: 0 });
  assert.deepEqual(guessColumns(['x', null], 'skus'), {});
});
