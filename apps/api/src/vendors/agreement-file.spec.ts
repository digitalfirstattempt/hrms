import { storedFileName } from '../candidates/resume-file.js';
import {
  agreementType,
  AGREEMENT_MAX_BYTES,
  isAgreementMimeType,
} from './agreement-file.js';

const file = (originalname: string, bytes: number[]) => ({
  originalname,
  size: bytes.length,
  buffer: Buffer.from(bytes),
});

const PDF_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d];
const ZIP_BYTES = [0x50, 0x4b, 0x03, 0x04];

describe('agreementType', () => {
  it('accepts a PDF by name and first bytes, whatever the case of the extension', () => {
    expect(agreementType(file('Deepa agreement.PDF', PDF_BYTES))).toEqual({
      extension: '.pdf',
      mimeType: 'application/pdf',
    });
  });

  it('refuses DOCX and DOC (allowed for resumes, not agreements)', () => {
    expect(agreementType(file('Deepa.docx', ZIP_BYTES))).toBeNull();
    expect(
      agreementType(
        file('Deepa.doc', [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      ),
    ).toBeNull();
  });

  it('refuses a .pdf name with other bytes and a PDF with another name', () => {
    expect(agreementType(file('Deepa.pdf', ZIP_BYTES))).toBeNull();
    expect(agreementType(file('Deepa.txt', PDF_BYTES))).toBeNull();
  });
});

describe('agreement limits and names', () => {
  it('has the resume size limit and one MIME type', () => {
    expect(AGREEMENT_MAX_BYTES).toBe(2 * 1024 * 1024);
    expect(isAgreementMimeType('application/pdf')).toBe(true);
    expect(isAgreementMimeType('application/msword')).toBe(false);
  });

  it('falls back to agreement.pdf for a name with nothing left, and resume.pdf by default', () => {
    expect(storedFileName('', '.pdf', 'agreement')).toBe('agreement.pdf');
    expect(storedFileName('.pdf', '.pdf', 'agreement')).toBe('agreement.pdf');
    expect(storedFileName('', '.pdf')).toBe('resume.pdf');
  });
});
