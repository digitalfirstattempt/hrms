import {
  attachmentDisposition,
  resumeType,
  storedFileName,
} from './resume-file.js';

const PDF = Buffer.from('%PDF-1.7\n...');
const DOCX = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
const DOC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);

const file = (originalname: string, buffer: Buffer) => ({
  originalname,
  buffer,
  size: buffer.length,
});

describe('resumeType', () => {
  it('accepts a PDF, DOCX and DOC whose bytes match the extension', () => {
    expect(resumeType(file('Deepa.pdf', PDF))).toEqual({
      extension: '.pdf',
      mimeType: 'application/pdf',
    });
    expect(resumeType(file('Deepa.docx', DOCX))).toEqual({
      extension: '.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(resumeType(file('Deepa.doc', DOC))).toEqual({
      extension: '.doc',
      mimeType: 'application/msword',
    });
  });

  it('reads the extension case-insensitively', () => {
    expect(resumeType(file('DEEPA.PDF', PDF))?.extension).toBe('.pdf');
  });

  it.each([
    ['another format', 'Deepa.txt', PDF],
    ['no extension', 'Deepa', PDF],
    ['a PDF name with other bytes', 'Deepa.pdf', Buffer.from('<html>')],
    ['a DOCX name with PDF bytes', 'Deepa.docx', PDF],
    ['a DOC name with zip bytes', 'Deepa.doc', DOCX],
    ['a file shorter than the signature', 'Deepa.pdf', Buffer.from('%P')],
    ['an empty file', 'Deepa.pdf', Buffer.alloc(0)],
    ['a disguised executable', 'Deepa.pdf.exe', PDF],
  ])('refuses %s', (_case, name, buffer) => {
    expect(resumeType(file(name, buffer))).toBeNull();
  });
});

describe('storedFileName', () => {
  it('keeps a normal name', () => {
    expect(storedFileName('Deepa resume.pdf', '.pdf')).toBe('Deepa resume.pdf');
  });

  it('drops directory parts and control characters', () => {
    expect(storedFileName('C:\\Users\\x\\Deepa.pdf', '.pdf')).toBe('Deepa.pdf');
    expect(storedFileName('../../Deepa\r\n.pdf', '.pdf')).toBe('Deepa.pdf');
  });

  it('falls back to resume.<ext> when nothing is left', () => {
    expect(storedFileName('  ', '.doc')).toBe('resume.doc');
    expect(storedFileName('.pdf', '.pdf')).toBe('resume.pdf');
  });

  it('cuts a long name to 200 characters and keeps the extension', () => {
    const name = storedFileName(`${'a'.repeat(300)}.docx`, '.docx');
    expect(name).toHaveLength(200);
    expect(name.endsWith('.docx')).toBe(true);
  });
});

describe('attachmentDisposition', () => {
  it('quotes an ASCII-safe filename and adds the exact UTF-8 name', () => {
    expect(attachmentDisposition('Deepa résumé "v2".pdf')).toBe(
      `attachment; filename="Deepa r_sum_ _v2_.pdf"; filename*=UTF-8''Deepa%20r%C3%A9sum%C3%A9%20%22v2%22.pdf`,
    );
  });
});
