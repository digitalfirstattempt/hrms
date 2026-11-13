import { deflateRawSync } from 'node:zlib';
import { ImportFileError } from './import-file-error.js';
import {
  isOldExcel,
  isZip,
  readXlsx,
  XLSX_NOT_READABLE,
} from './xlsx-reader.js';

type Entry = { name: string; xml: string; method?: 0 | 8 | 99 };

/** A minimal zip archive: local headers, a central directory and the end record, as the reader walks them. */
function zip(entries: Entry[], tweak: { count?: number; localSig?: boolean; centralSig?: boolean; shortData?: boolean; declaredSize?: number } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const raw = Buffer.from(e.xml, 'utf8');
    const method = e.method ?? 0;
    const data = method === 8 ? deflateRawSync(raw) : method === 99 ? Buffer.from('xx') : raw;
    const name = Buffer.from(e.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(tweak.localSig === false ? 0 : 0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const body = Buffer.concat([local, name, data]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(tweak.centralSig === false ? 0 : 0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(tweak.shortData ? data.length + 5000 : data.length, 20);
    central.writeUInt32LE(tweak.declaredSize ?? raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    locals.push(body);
    offset += body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(tweak.count ?? entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const WORKBOOK = (rid = 'rId1') =>
  `<workbook><sheets><sheet name="S" sheetId="1" r:id="${rid}"/></sheets></workbook>`;
const RELS = (target: string, id = 'rId1') =>
  `<Relationships><Relationship Id="${id}" Type="x" Target="${target}"/></Relationships>`;

function book(sheetXml: string, extra: Entry[] = [], over: { workbook?: string; rels?: string | null; path?: string } = {}): Buffer {
  const entries: Entry[] = [
    { name: 'xl/workbook.xml', xml: over.workbook ?? WORKBOOK() },
    ...(over.rels === null ? [] : [{ name: 'xl/_rels/workbook.xml.rels', xml: over.rels ?? RELS('worksheets/sheet1.xml') }]),
    { name: over.path ?? 'xl/worksheets/sheet1.xml', xml: sheetXml },
    ...extra,
  ];
  return zip(entries);
}

const sheet = (rows: string) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;

describe('file sniffing', () => {
  it('recognises a zip by its first four bytes and an old Excel file by its OLE signature', () => {
    expect(isZip(zip([]))).toBe(false);
    expect(isZip(book(sheet('')))).toBe(true);
    expect(isZip(Buffer.from('PK'))).toBe(false);
    expect(isOldExcel(Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.from('xx')]))).toBe(true);
    expect(isOldExcel(Buffer.from('d0cf11e0a1b11ae1', 'hex'))).toBe(false);
    expect(isOldExcel(Buffer.from('plain,csv,text,here'))).toBe(false);
  });
});

describe('readXlsx cells', () => {
  it('reads shared strings (with rich-text runs and entities), inline strings, numbers and booleans', () => {
    const shared = {
      name: 'xl/sharedStrings.xml',
      xml:
        '<sst><si><t>Deepa &amp; Co</t></si><si><r><t xml:space="preserve">Hello </t></r><r><t>World</t></r></si><si><t>&#65;&#x42;</t></si></sst>',
    };
    const rows = sheet(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>inline</t></is></c><c r="B2"><v>42</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="b"><v>0</v></c></row>',
    );
    expect(readXlsx(book(rows, [shared]))).toEqual([
      { line: 1, fields: ['Deepa & Co', 'Hello World', 'AB'] },
      { line: 2, fields: ['inline', '42', 'TRUE', 'FALSE'] },
    ]);
  });

  it('keeps a decimal or huge number as its stored text and a whole number without an exponent', () => {
    const rows = sheet(
      '<row r="1"><c r="A1"><v>1.5</v></c><c r="B1"><v>9876543210</v></c><c r="C1"><v>1E+21</v></c><c r="D1"><v>abc</v></c></row>',
    );
    expect(readXlsx(book(rows))[0]?.fields).toEqual(['1.5', '9876543210', '1E+21', 'abc']);
  });

  it('gives a formula string result decoded, an unknown shared index as empty and an unknown entity as written', () => {
    const rows = sheet(
      '<row r="1"><c r="A1" t="str"><v>a &lt; b</v></c><c r="B1" t="s"><v>9</v></c><c r="C1" t="str"><v>&unknown;</v></c></row>',
    );
    expect(readXlsx(book(rows, [{ name: 'xl/sharedStrings.xml', xml: '<sst><si><t>x</t></si></sst>' }]))[0]?.fields).toEqual([
      'a < b',
      '',
      '&unknown;',
    ]);
  });

  it('pads skipped columns with empty strings and leaves a cell with no value empty', () => {
    const rows = sheet('<row r="1"><c r="C1"><v>3</v></c><c r="A1"/><c r="B1" t="s"></c></row>');
    expect(readXlsx(book(rows))[0]?.fields).toEqual(['', '', '3']);
  });

  it('reads two-letter columns and ignores a cell beyond column 256', () => {
    const rows = sheet('<row r="1"><c r="AA1"><v>1</v></c><c r="IW1"><v>2</v></c><c><v>7</v></c></row>');
    const out = readXlsx(book(rows))[0]?.fields ?? [];
    expect(out[26]).toBe('1');
    expect(out).toHaveLength(27);
  });

  it('drops blank rows, keeps the sheet line of the others and numbers a row with no r attribute', () => {
    const rows = sheet(
      '<row r="1"><c r="A1"><v>a</v></c></row><row r="2"/><row r="3"><c r="A3" t="inlineStr"><is><t>  </t></is></c></row><row><c r="A4"><v>d</v></c></row>',
    );
    expect(readXlsx(book(rows))).toEqual([
      { line: 1, fields: ['a'] },
      { line: 2, fields: ['d'] },
    ]);
  });

  it('stops after more than the maximum rows so a huge sheet is not parsed to the end', () => {
    const rows = sheet(
      Array.from({ length: 10 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join(''),
    );
    expect(readXlsx(book(rows), 3)).toHaveLength(4);
    expect(readXlsx(book(rows))).toHaveLength(10);
  });
});

describe('readXlsx sheet lookup and archive checks', () => {
  const one = sheet('<row r="1"><c r="A1"><v>1</v></c></row>');

  it('follows the relationship of the first sheet, relative or absolute', () => {
    expect(readXlsx(book(one, [], { rels: RELS('worksheets/other.xml'), path: 'xl/worksheets/other.xml' }))).toHaveLength(1);
    expect(readXlsx(book(one, [], { rels: RELS('/xl/custom/s.xml'), path: 'xl/custom/s.xml' }))).toHaveLength(1);
  });

  it('falls back to sheet1 when the workbook names no sheet, the relationship is unknown or has no target', () => {
    expect(readXlsx(book(one, [], { workbook: '<workbook/>' }))).toHaveLength(1);
    expect(readXlsx(book(one, [], { rels: RELS('x.xml', 'rId9') }))).toHaveLength(1);
    expect(readXlsx(book(one, [], { rels: '<Relationships><Relationship Id="rId1"/></Relationships>' }))).toHaveLength(1);
    expect(readXlsx(book(one, [], { rels: null }))).toHaveLength(1);
  });

  it('compares the relationship id as text and never as a pattern', () => {
    const wb = WORKBOOK('r.*d1');
    const decoy = { name: 'xl/worksheets/x.xml', xml: sheet('<row r="1"><c r="A1"><v>DECOY</v></c></row>') };
    // 'r.*d1' would match 'rId1' as a pattern; compared as text it does not, so the default sheet1 is read
    expect(readXlsx(book(one, [decoy], { workbook: wb, rels: RELS('worksheets/x.xml', 'rId1') }))[0]?.fields).toEqual(['1']);
  });

  it('reads deflated parts', () => {
    const entries: Entry[] = [
      { name: 'xl/workbook.xml', xml: WORKBOOK(), method: 8 },
      { name: 'xl/_rels/workbook.xml.rels', xml: RELS('worksheets/sheet1.xml'), method: 8 },
      { name: 'xl/worksheets/sheet1.xml', xml: one, method: 8 },
    ];
    expect(readXlsx(zip(entries))).toEqual([{ line: 1, fields: ['1'] }]);
  });

  it('refuses a file that is not a zip archive', () => {
    expect(() => readXlsx(Buffer.from('not a zip at all, just some text bytes'))).toThrow(XLSX_NOT_READABLE);
    expect(() => readXlsx(Buffer.from('x'))).toThrow(ImportFileError);
  });

  it('refuses an archive with too many entries, a bad central or local header or truncated data', () => {
    expect(() => readXlsx(zip([{ name: 'a', xml: '' }], { count: 201 }))).toThrow(XLSX_NOT_READABLE);
    expect(() => readXlsx(zip([{ name: 'xl/workbook.xml', xml: '' }], { centralSig: false }))).toThrow(XLSX_NOT_READABLE);
    expect(() => readXlsx(zip([{ name: 'xl/workbook.xml', xml: '' }], { localSig: false }))).toThrow(XLSX_NOT_READABLE);
    expect(() => readXlsx(zip([{ name: 'xl/workbook.xml', xml: '<w/>' }], { shortData: true }))).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a workbook without workbook.xml or a sheet that is missing', () => {
    expect(() => readXlsx(zip([{ name: 'xl/other.xml', xml: '<a/>' }]))).toThrow(XLSX_NOT_READABLE);
    expect(
      () =>
        readXlsx(
          zip([
            { name: 'xl/workbook.xml', xml: WORKBOOK() },
            { name: 'xl/_rels/workbook.xml.rels', xml: RELS('worksheets/missing.xml') },
          ]),
        ),
    ).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a part that claims to unpack to more than 16 MB, an unknown compression method and corrupt deflate data', () => {
    expect(() => readXlsx(zip([{ name: 'xl/workbook.xml', xml: WORKBOOK() }], { declaredSize: 17 * 1024 * 1024 }))).toThrow(
      XLSX_NOT_READABLE,
    );
    expect(() => readXlsx(zip([{ name: 'xl/workbook.xml', xml: WORKBOOK(), method: 99 }]))).toThrow(XLSX_NOT_READABLE);
    expect(() => readXlsx(zip([{ name: 'xl/workbook.xml', xml: WORKBOOK(), method: 99 }, { name: 'a', xml: '' }]))).toThrow(
      XLSX_NOT_READABLE,
    );
    const bad = zip([{ name: 'xl/workbook.xml', xml: WORKBOOK(), method: 8 }]);
    // corrupt the deflate stream inside the local record
    bad.fill(0xff, 30 + 'xl/workbook.xml'.length, 30 + 'xl/workbook.xml'.length + 6);
    expect(() => readXlsx(bad)).toThrow(XLSX_NOT_READABLE);
  });
});
