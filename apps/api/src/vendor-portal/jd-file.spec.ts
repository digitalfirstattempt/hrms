import { inflateRawSync } from 'node:zlib';
import { attachmentDisposition } from '../common/content-disposition.js';
import { jdFileName, jdText, jdZip, NO_JOB_TEXT } from './jd-file.js';

describe('jdText', () => {
  it('is the title, the location and the job text', () => {
    expect(
      jdText({
        title: 'Sales executive',
        location: 'Surat',
        description: 'Field work.\r\nWeekly reports.',
      }),
    ).toBe(
      'Sales executive\nLocation: Surat\n\nField work.\nWeekly reports.\n',
    );
  });

  it('leaves the location line out and says so when there is no job text', () => {
    expect(
      jdText({
        title: 'Accounts assistant',
        location: null,
        description: null,
      }),
    ).toBe(`Accounts assistant\n\n${NO_JOB_TEXT}\n`);
    expect(jdText({ title: 'A', location: null, description: '   ' })).toBe(
      `A\n\n${NO_JOB_TEXT}\n`,
    );
  });
});

/** A UTF-16 surrogate with no partner: what a cut through an emoji leaves behind. */
const LONE_SURROGATE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe('jdFileName', () => {
  it('keeps the title and adds -JD.txt, without path characters', () => {
    expect(jdFileName('Sales executive')).toBe('Sales executive-JD.txt');
    expect(jdFileName('../../etc/passwd')).toBe('.. .. etc passwd-JD.txt');
    expect(jdFileName('QA: "lead"\t?')).toBe('QA lead-JD.txt');
  });

  it('turns control characters and every reserved character into a space and keeps other scripts', () => {
    expect(jdFileName('a\u0000b\nc\u001fd')).toBe('a b c d-JD.txt');
    expect(jdFileName('a\\b*c<d>e|f')).toBe('a b c d e f-JD.txt');
    expect(jdFileName('  सेल्स   executive  ')).toBe('सेल्स executive-JD.txt');
  });

  it('never leaves a path separator in the name', () => {
    for (const title of ['a/b', 'a\\b', '../x', 'C:\\Windows\\x']) {
      expect(jdFileName(title)).not.toMatch(/[\\/:]/);
    }
  });

  it('cuts a long title by characters, so an emoji at the limit is kept whole or dropped, never split', () => {
    // The emoji is code points 119-120 (UTF-16 units 119-120): a unit-based cut would split it.
    const straddling = jdFileName(`${'x'.repeat(119)}😀tail`);
    expect(straddling).toBe(`${'x'.repeat(119)}😀-JD.txt`);
    const dropped = jdFileName(`${'x'.repeat(120)}😀tail`);
    expect(dropped).toBe(`${'x'.repeat(120)}-JD.txt`);
    for (const name of [straddling, dropped]) {
      // A lone surrogate makes `encodeURIComponent` throw: the download would be a 500.
      expect(() => encodeURIComponent(name)).not.toThrow();
      expect(() => attachmentDisposition(name)).not.toThrow();
      expect(name).not.toMatch(LONE_SURROGATE);
    }
    expect([...jdFileName('😀'.repeat(200))].length).toBe(
      120 + '-JD.txt'.length,
    );
  });

  it('falls back when nothing is left and caps a long title', () => {
    expect(jdFileName('///')).toBe('Job description-JD.txt');
    expect(jdFileName('x'.repeat(300))).toBe(`${'x'.repeat(120)}-JD.txt`);
  });
});

describe('jdZip', () => {
  /** File names and texts, read from the central directory. */
  function files(zip: Buffer): Record<string, string> {
    const out: Record<string, string> = {};
    let at = zip.readUInt32LE(zip.length - 6);
    for (let i = 0; i < zip.readUInt16LE(zip.length - 12); i++) {
      const size = zip.readUInt32LE(at + 20);
      const nameLength = zip.readUInt16LE(at + 28);
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26);
      out[zip.toString('utf8', at + 46, at + 46 + nameLength)] = inflateRawSync(
        zip.subarray(start, start + size),
      ).toString('utf8');
      at += 46 + nameLength;
    }
    return out;
  }

  it('holds one text file per job, named by title, and nothing else', () => {
    const result = files(
      jdZip([
        {
          title: 'Java / Backend',
          location: 'Pune',
          description: 'Build APIs.',
        },
        { title: 'Sales', location: null, description: null },
      ]),
    );
    expect(Object.keys(result)).toEqual([
      'Java Backend-JD.txt',
      'Sales-JD.txt',
    ]);
    expect(result['Java Backend-JD.txt']).toBe(
      'Java / Backend\nLocation: Pune\n\nBuild APIs.\n',
    );
    expect(result['Sales-JD.txt']).toBe(`Sales\n\n${NO_JOB_TEXT}\n`);
  });

  it('numbers files whose titles give the same name, ignoring case', () => {
    const job = { title: 'Sales', location: null, description: 'x' };
    expect(
      Object.keys(files(jdZip([job, { ...job, title: 'sales' }, job]))),
    ).toEqual(['Sales-JD.txt', 'sales (2)-JD.txt', 'Sales (3)-JD.txt']);
  });
});
