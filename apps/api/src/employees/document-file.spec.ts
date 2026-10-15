import { EMPLOYEE_DOCUMENT_MAX_BYTES } from '@fa/shared';
import { RESUME_MAX_BYTES, storedFileName } from '../candidates/resume-file.js';
import { documentType, isDocumentMimeType } from './document-file.js';

const PDF = Buffer.from('%PDF-1.7\n...');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

const file = (originalname: string, buffer: Buffer) => ({
  originalname,
  buffer,
  size: buffer.length,
});

describe('documentType', () => {
  it('accepts a PDF, JPG, JPEG and PNG whose bytes match the extension', () => {
    expect(documentType(file('Deepa.pdf', PDF))).toEqual({
      extension: '.pdf',
      mimeType: 'application/pdf',
    });
    expect(documentType(file('Deepa.jpg', JPEG))).toEqual({
      extension: '.jpg',
      mimeType: 'image/jpeg',
    });
    expect(documentType(file('Deepa.png', PNG))).toEqual({
      extension: '.png',
      mimeType: 'image/png',
    });
  });

  it('stores .jpeg as .jpg and reads the extension case-insensitively', () => {
    expect(documentType(file('DEEPA.JPEG', JPEG))).toEqual({
      extension: '.jpg',
      mimeType: 'image/jpeg',
    });
  });

  it.each([
    ['another format', 'Deepa.docx', PDF],
    ['no extension', 'Deepa', PDF],
    ['a PDF name with other bytes', 'Deepa.pdf', Buffer.from('<html>')],
    ['a PNG name with JPEG bytes', 'Deepa.png', JPEG],
    ['a JPG name with PNG bytes', 'Deepa.jpg', PNG],
    ['a file shorter than the signature', 'Deepa.png', Buffer.from([0x89])],
    ['an empty file', 'Deepa.pdf', Buffer.alloc(0)],
    ['a disguised executable', 'Deepa.pdf.exe', PDF],
    ['an SVG', 'Deepa.svg', Buffer.from('<svg/>')],
  ])('refuses %s', (_case, name, buffer) => {
    expect(documentType(file(name, buffer))).toBeNull();
  });
});

describe('document limits and names', () => {
  it('keeps the resume size limit (D-023)', () => {
    expect(EMPLOYEE_DOCUMENT_MAX_BYTES).toBe(RESUME_MAX_BYTES);
  });

  it('falls back to document.<ext> when no usable name is left', () => {
    expect(storedFileName('  ', '.png', 'document')).toBe('document.png');
  });

  it('knows its stored MIME types', () => {
    expect(isDocumentMimeType('image/png')).toBe(true);
    expect(isDocumentMimeType('image/svg+xml')).toBe(false);
  });
});
