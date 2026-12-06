import { crc32, deflateRawSync } from 'node:zlib';
import { ImportFileError } from './import-file-error.js';
import {
  XLSX_NOT_READABLE,
  isOldExcel,
  isZip,
  readXlsx,
} from './xlsx-reader.js';

type Entry = {
  name: string;
  /** The bytes as they sit in the archive (already deflated for method 8). */
  data: Buffer;
  method?: number;
  /** The uncompressed size the headers declare; defaults to the data length. */
  size?: number;
};

/** A zip archive with the given entries, a central directory and an end record with an optional comment. */
function zip(
  entries: Entry[],
  {
    comment = '',
    count = entries.length,
  }: { comment?: string; count?: number } = {},
): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data, method = 0, size = data.length } of entries) {
    const nameBytes = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(size, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    central.push(head, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(Buffer.byteLength(comment), 20);
  return Buffer.concat([...locals, directory, end, Buffer.from(comment)]);
}

const utf8 = (text: string) => Buffer.from(text, 'utf8');
const entry = (name: string, text: string): Entry => ({
  name,
  data: utf8(text),
});

const WORKBOOK = (rid = 'rId1') =>
  `<workbook><sheets><sheet name="S" r:id="${rid}"/></sheets></workbook>`;
const RELS = (target: string, id = 'rId1') =>
  `<Relationships><Relationship Id="${id}" Target="${target}"/></Relationships>`;

/** A workbook with its first sheet on `xl/worksheets/sheet1.xml`. */
function workbook(
  sheetXml: string,
  { shared }: { shared?: string } = {},
): Buffer {
  return zip([
    entry('xl/workbook.xml', WORKBOOK()),
    entry('xl/_rels/workbook.xml.rels', RELS('worksheets/sheet1.xml')),
    ...(shared === undefined ? [] : [entry('xl/sharedStrings.xml', shared)]),
    entry(
      'xl/worksheets/sheet1.xml',
      `<worksheet><sheetData>${sheetXml}</sheetData></worksheet>`,
    ),
  ]);
}

const inline = (ref: string, text: string) =>
  `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const row = (r: number, ...cells: string[]) =>
  `<row r="${r}">${cells.join('')}</row>`;
const fields = (buffer: Buffer, max?: number) =>
  readXlsx(buffer, max).map((r) => r.fields);

describe('isZip and isOldExcel', () => {
  it('isZip needs more than 4 bytes that start with the local file signature', () => {
    const signature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    expect(isZip(signature)).toBe(false);
    expect(isZip(Buffer.concat([signature, Buffer.from([0])]))).toBe(true);
    expect(isZip(Buffer.from('abcdefgh'))).toBe(false);
  });

  it('isOldExcel needs more than 8 bytes that start with the OLE2 magic', () => {
    const magic = Buffer.from('d0cf11e0a1b11ae1', 'hex');
    expect(isOldExcel(magic)).toBe(false);
    expect(isOldExcel(Buffer.concat([magic, Buffer.from([0])]))).toBe(true);
    expect(
      isOldExcel(
        Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.alloc(9)]),
      ),
    ).toBe(false);
  });
});

describe('readXlsx archive handling', () => {
  const minimal = () => workbook(row(1, inline('A1', 'name')));

  it('finds the end record in front of a long zip comment', () => {
    const buffer = zip(
      [
        entry('xl/workbook.xml', WORKBOOK()),
        entry('xl/_rels/workbook.xml.rels', RELS('worksheets/sheet1.xml')),
        entry(
          'xl/worksheets/sheet1.xml',
          `<sheetData>${row(1, inline('A1', 'name'))}</sheetData>`,
        ),
      ],
      { comment: 'x'.repeat(1000) },
    );
    expect(fields(buffer)).toEqual([['name']]);
  });

  it('refuses bytes with no end record', () => {
    expect(() => readXlsx(Buffer.alloc(200, 7))).toThrow(
      new ImportFileError(XLSX_NOT_READABLE),
    );
    expect(() => readXlsx(Buffer.from('PK'))).toThrow(ImportFileError);
  });

  it('refuses a central directory with more than 200 entries and accepts 200', () => {
    const entries = Array.from({ length: 201 }, (_, i) =>
      entry(`xl/extra${i}.xml`, '<a/>'),
    );
    expect(() => readXlsx(zip(entries))).toThrow(XLSX_NOT_READABLE);
    const two: Entry[] = [
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/_rels/workbook.xml.rels', RELS('worksheets/sheet1.xml')),
      entry(
        'xl/worksheets/sheet1.xml',
        `<sheetData>${row(1, inline('A1', 'name'))}</sheetData>`,
      ),
    ];
    const filler = Array.from({ length: 197 }, (_, i) =>
      entry(`xl/extra${i}.xml`, '<a/>'),
    );
    expect(fields(zip([...two, ...filler]))).toEqual([['name']]);
  });

  it('refuses a central header with a wrong signature', () => {
    const buffer = Buffer.from(minimal());
    const at = buffer.readUInt32LE(buffer.length - 22 + 16);
    buffer.writeUInt32LE(0xdeadbeef, at);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a central directory that starts past the end of the buffer', () => {
    const buffer = Buffer.from(minimal());
    buffer.writeUInt32LE(buffer.length, buffer.length - 22 + 16);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a local header with a wrong signature', () => {
    const buffer = Buffer.from(minimal());
    buffer.writeUInt32LE(0, 0);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a part whose data runs past the end of the buffer', () => {
    const buffer = Buffer.from(minimal());
    const at = buffer.readUInt32LE(buffer.length - 22 + 16);
    buffer.writeUInt32LE(buffer.length, at + 20);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a workbook with no workbook part', () => {
    const buffer = zip([entry('xl/other.xml', '<a/>')]);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a workbook whose sheet part is missing', () => {
    const buffer = zip([
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/_rels/workbook.xml.rels', RELS('worksheets/sheet9.xml')),
    ]);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('refuses a part that declares more than 16 MiB before inflating it', () => {
    const buffer = zip([
      {
        name: 'xl/workbook.xml',
        data: deflateRawSync(utf8(WORKBOOK())),
        method: 8,
        size: 16 * 1024 * 1024 + 1,
      },
    ]);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('accepts a part that declares exactly 16 MiB', () => {
    const buffer = zip([
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/_rels/workbook.xml.rels', RELS('worksheets/sheet1.xml')),
      {
        name: 'xl/worksheets/sheet1.xml',
        data: utf8(`<sheetData>${row(1, inline('A1', 'name'))}</sheetData>`),
        size: 16 * 1024 * 1024,
      },
    ]);
    expect(fields(buffer)).toEqual([['name']]);
  });

  it('refuses an unknown compression method', () => {
    const buffer = zip([
      { name: 'xl/workbook.xml', data: utf8(WORKBOOK()), method: 12 },
    ]);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('stops a deflate bomb that declares a small size but inflates past 16 MiB', () => {
    const bomb = deflateRawSync(Buffer.alloc(17 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(100_000);
    const buffer = zip([
      { name: 'xl/workbook.xml', data: bomb, method: 8, size: 100 },
    ]);
    expect(() => readXlsx(buffer)).toThrow(
      new ImportFileError(XLSX_NOT_READABLE),
    );
  });

  it('refuses a corrupt deflate stream', () => {
    const buffer = zip([
      {
        name: 'xl/workbook.xml',
        data: Buffer.from([0xff, 0xff, 0xff, 0xff]),
        method: 8,
        size: 10,
      },
    ]);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('reads a deflated sheet and a stored one alike', () => {
    const sheet = `<sheetData>${row(1, inline('A1', 'Deepa'))}</sheetData>`;
    const buffer = zip([
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/_rels/workbook.xml.rels', RELS('worksheets/sheet1.xml')),
      {
        name: 'xl/worksheets/sheet1.xml',
        data: deflateRawSync(utf8(sheet)),
        method: 8,
        size: sheet.length,
      },
    ]);
    expect(fields(buffer)).toEqual([['Deepa']]);
    expect(fields(minimal())).toEqual([['name']]);
  });
});

describe('readXlsx sheet choice', () => {
  const sheet = (text: string) =>
    `<sheetData>${row(1, inline('A1', text))}</sheetData>`;

  it('follows a relative target through the workbook relationships', () => {
    const buffer = zip([
      entry('xl/workbook.xml', WORKBOOK('rId7')),
      entry(
        'xl/_rels/workbook.xml.rels',
        RELS('worksheets/sheet2.xml', 'rId7'),
      ),
      entry('xl/worksheets/sheet1.xml', sheet('one')),
      entry('xl/worksheets/sheet2.xml', sheet('two')),
    ]);
    expect(fields(buffer)).toEqual([['two']]);
  });

  it('follows an absolute target', () => {
    const buffer = zip([
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/_rels/workbook.xml.rels', RELS('/xl/worksheets/sheet3.xml')),
      entry('xl/worksheets/sheet1.xml', sheet('one')),
      entry('xl/worksheets/sheet3.xml', sheet('three')),
    ]);
    expect(fields(buffer)).toEqual([['three']]);
  });

  it('falls back to sheet1 with no relationships part or an unmatched id', () => {
    const noRels = zip([
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/worksheets/sheet1.xml', sheet('one')),
    ]);
    expect(fields(noRels)).toEqual([['one']]);
    const unmatched = zip([
      entry('xl/workbook.xml', WORKBOOK('rId1')),
      entry(
        'xl/_rels/workbook.xml.rels',
        RELS('worksheets/sheet2.xml', 'rId9'),
      ),
      entry('xl/worksheets/sheet1.xml', sheet('one')),
      entry('xl/worksheets/sheet2.xml', sheet('two')),
    ]);
    expect(fields(unmatched)).toEqual([['one']]);
  });

  it('falls back to sheet1 when the workbook names no sheet', () => {
    const buffer = zip([
      entry('xl/workbook.xml', '<workbook><sheets/></workbook>'),
      entry('xl/worksheets/sheet1.xml', sheet('one')),
    ]);
    expect(fields(buffer)).toEqual([['one']]);
  });
});

describe('readXlsx cells', () => {
  it('decodes the five named entities and leaves an unknown one as written', () => {
    const buffer = workbook(
      row(
        1,
        '<c r="A1" t="str"><v>&amp;&lt;&gt;&quot;&apos;</v></c>',
        '<c r="B1" t="str"><v>&nbsp;x</v></c>',
      ),
    );
    expect(fields(buffer)).toEqual([[`&<>"'`, '&nbsp;x']]);
  });

  it('decodes decimal and hex character references, including one outside the basic plane', () => {
    const buffer = workbook(
      row(
        1,
        '<c r="A1" t="str"><v>&#65;&#x41;</v></c>',
        '<c r="B1" t="str"><v>&#x1F600;</v></c>',
      ),
    );
    expect(fields(buffer)).toEqual([['AA', '\u{1F600}']]);
  });

  it('does not throw for a character reference past the last code point', () => {
    const buffer = workbook(
      row(
        1,
        '<c r="A1" t="str"><v>&#x110000;</v></c>',
        '<c r="B1" t="str"><v>&#99999999999;</v></c>',
        inline('C1', 'ok&#x110000;'),
      ),
    );
    expect(() => readXlsx(buffer)).not.toThrow(RangeError);
    expect(fields(buffer)[0][2]).toContain('ok');
  });

  it('maps cell references to zero-based columns, lowercase included', () => {
    const buffer = workbook(
      row(
        1,
        inline('A1', 'a'),
        inline('Z1', 'z'),
        inline('aa1', 'aa'),
        inline('AB12', 'ab'),
      ),
    );
    const [only] = fields(buffer);
    expect(only[0]).toBe('a');
    expect(only[25]).toBe('z');
    expect(only[26]).toBe('aa');
    expect(only[27]).toBe('ab');
    expect(only).toHaveLength(28);
  });

  it('skips a cell with no reference', () => {
    const buffer = workbook(
      row(1, '<c t="inlineStr"><is><t>lost</t></is></c>', inline('A1', 'kept')),
    );
    expect(fields(buffer)).toEqual([['kept']]);
  });

  it('keeps whole numbers without an exponent and other numbers as stored', () => {
    const num = (ref: string, v: string) => `<c r="${ref}"><v>${v}</v></c>`;
    const buffer = workbook(
      row(
        1,
        num('A1', '42'),
        num('B1', '1.5'),
        num('C1', '1e3'),
        num('D1', '12345678901234567890'),
        num('E1', '-0'),
        num('F1', '9876543210'),
        num('G1', '45000'),
      ),
    );
    expect(fields(buffer)).toEqual([
      ['42', '1.5', '1000', '12345678901234567890', '0', '9876543210', '45000'],
    ]);
  });

  it('reads an empty number cell as empty text, not zero', () => {
    const buffer = workbook(
      row(1, inline('A1', 'x'), '<c r="B1"><v></v></c>', '<c r="C1"/>'),
    );
    expect(fields(buffer)).toEqual([['x', '', '']]);
  });

  it('joins the runs of a rich-text inline string', () => {
    const buffer = workbook(
      row(
        1,
        '<c r="A1" t="inlineStr"><is><r><t>Ka</t></r><r><t xml:space="preserve">mal</t></r></is></c>',
      ),
    );
    expect(fields(buffer)).toEqual([['Kamal']]);
  });

  it('reads shared strings by index, an index past the list as empty, and no shared part as empty', () => {
    const sharedCell = (ref: string, index: number) =>
      `<c r="${ref}" t="s"><v>${index}</v></c>`;
    const shared =
      '<sst><si><t>zero</t></si><si><r><t>one</t></r><r><t>!</t></r></si></sst>';
    const sheet = row(
      1,
      sharedCell('A1', 1),
      sharedCell('B1', 0),
      sharedCell('C1', 9),
      inline('D1', 'x'),
    );
    expect(fields(workbook(sheet, { shared }))).toEqual([
      ['one!', 'zero', '', 'x'],
    ]);
    expect(fields(workbook(sheet))).toEqual([['', '', '', 'x']]);
  });

  it('keeps later shared strings aligned after an empty self-closing entry', () => {
    const shared =
      '<sst><si><t>zero</t></si><si/><si><t>two</t></si><si><t>three</t></si></sst>';
    const sheet = row(
      1,
      '<c r="A1" t="s"><v>0</v></c>',
      '<c r="B1" t="s"><v>1</v></c>',
      '<c r="C1" t="s"><v>2</v></c>',
      '<c r="D1" t="s"><v>3</v></c>',
    );
    expect(fields(workbook(sheet, { shared }))).toEqual([
      ['zero', '', 'two', 'three'],
    ]);
  });

  it('maps booleans to TRUE and FALSE and passes error and string results through decoded', () => {
    const buffer = workbook(
      row(
        1,
        '<c r="A1" t="b"><v>1</v></c>',
        '<c r="B1" t="b"><v>0</v></c>',
        '<c r="C1" t="str"><v>a &amp; b</v></c>',
        '<c r="D1" t="e"><v>#N/A</v></c>',
      ),
    );
    expect(fields(buffer)).toEqual([['TRUE', 'FALSE', 'a & b', '#N/A']]);
  });

  it('pads skipped columns with empty strings and drops columns past 255', () => {
    const buffer = workbook(
      row(1, inline('A1', 'x'), inline('D1', 'y'), inline('IW1', 'far')),
    );
    expect(fields(buffer)).toEqual([['x', '', '', 'y']]);
    const edge = workbook(row(1, inline('IV1', 'last'), inline('IW1', 'past')));
    const [only] = fields(edge);
    expect(only).toHaveLength(256);
    expect(only[255]).toBe('last');
  });

  it('drops all-empty rows but keeps the sheet line numbers of the others', () => {
    const buffer = workbook(
      [
        row(1, inline('A1', 'a')),
        row(2, inline('A2', '  ')),
        '<row r="3"/>',
        row(4, inline('A4', 'b')),
      ].join(''),
    );
    expect(readXlsx(buffer).map((r) => r.line)).toEqual([1, 4]);
  });

  it('falls back to the running row count when a row has no r attribute', () => {
    const buffer = workbook(`<row>${inline('A1', 'a')}</row>`);
    expect(readXlsx(buffer)).toEqual([{ line: 1, fields: ['a'] }]);
  });

  it('stops after maxRows and returns maxRows + 1 rows', () => {
    const rows = Array.from({ length: 5 }, (_, i) =>
      row(i + 1, inline(`A${i + 1}`, `r${i + 1}`)),
    ).join('');
    const buffer = workbook(rows);
    expect(fields(buffer, 2)).toEqual([['r1'], ['r2'], ['r3']]);
    expect(fields(buffer, 5)).toHaveLength(5);
    expect(fields(buffer)).toHaveLength(5);
  });
});

describe('readXlsx r2-13 gaps', () => {
  it('leaves an entity named like an Object prototype key as written', () => {
    const buffer = workbook(
      row(
        1,
        '<c r="A1" t="str"><v>&constructor;</v></c>',
        '<c r="B1" t="str"><v>&toString;</v></c>',
        '<c r="C1" t="str"><v>&hasOwnProperty;x</v></c>',
      ),
    );
    expect(fields(buffer)).toEqual([
      ['&constructor;', '&toString;', '&hasOwnProperty;x'],
    ]);
  });

  it('keeps phonetic runs out of a shared string and an inline string', () => {
    const shared =
      '<sst><si><r><t>name</t></r><rPh sb="0" eb="1"><t>furigana</t></rPh></si></sst>';
    const sheet = row(
      1,
      '<c r="A1" t="s"><v>0</v></c>',
      '<c r="B1" t="inlineStr"><is><t>kept</t><rPh sb="0" eb="1"><t>ph</t></rPh></is></c>',
    );
    expect(fields(workbook(sheet, { shared }))).toEqual([['name', 'kept']]);
  });

  it('with maxRows 0 returns one row, the boundary maxRows + 1', () => {
    const buffer = workbook(
      row(1, inline('A1', 'a')) + row(2, inline('A2', 'b')),
    );
    expect(fields(buffer, 0)).toEqual([['a']]);
  });

  it('refuses an end record whose central directory offset is 0xFFFFFFFF (zip64)', () => {
    const buffer = Buffer.from(workbook(row(1, inline('A1', 'a'))));
    buffer.writeUInt32LE(0xffffffff, buffer.length - 22 + 16);
    expect(() => readXlsx(buffer)).toThrow(
      new ImportFileError(XLSX_NOT_READABLE),
    );
  });

  it('refuses a relative target that climbs with ../ (the path is not normalised)', () => {
    const buffer = zip([
      entry('xl/workbook.xml', WORKBOOK()),
      entry('xl/_rels/workbook.xml.rels', RELS('../xl/worksheets/sheet1.xml')),
      entry(
        'xl/worksheets/sheet1.xml',
        `<sheetData>${row(1, inline('A1', 'a'))}</sheetData>`,
      ),
    ]);
    expect(() => readXlsx(buffer)).toThrow(XLSX_NOT_READABLE);
  });

  it('shows 0.1 and 1E+20 as stored and -0 as 0', () => {
    const num = (ref: string, v: string) => `<c r="${ref}"><v>${v}</v></c>`;
    const buffer = workbook(
      row(1, num('A1', '-0'), num('B1', '0.1'), num('C1', '1E+20')),
    );
    expect(fields(buffer)).toEqual([['0', '0.1', '1E+20']]);
  });

  it('numbers a row without r from the kept rows, not the sheet position', () => {
    const buffer = workbook(
      row(1, inline('A1', 'a')) +
        '<row r="2"/>' +
        `<row>${inline('A3', 'b')}</row>`,
    );
    expect(readXlsx(buffer).map((r) => r.line)).toEqual([1, 2]);
  });
});
