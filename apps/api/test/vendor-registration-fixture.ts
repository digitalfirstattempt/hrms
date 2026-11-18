import { registrationDocumentsFor, type VendorType } from '@fa/shared';
import type { Test } from 'supertest';

/** The smallest bytes the document check takes as a PDF and a PNG (by signature). */
export const PDF_BYTES = Buffer.from('%PDF-1.4\n% Deepa test\n');
export const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);

export type RegistrationFile = { field: string; bytes: Buffer; name: string };

/** Every file a vendor of `type` must send (T-2065), the bank proof as a PNG and the rest as PDFs. */
export function registrationFiles(type: VendorType): RegistrationFile[] {
  return registrationDocumentsFor(type).map((d) =>
    d.field === 'bankProof'
      ? { field: d.field, bytes: PNG_BYTES, name: 'cheque.png' }
      : { field: d.field, bytes: PDF_BYTES, name: `${d.field}.pdf` },
  );
}

/**
 * Sends a registration form: `data` as JSON and the files. `files` defaults to the full set for the body's vendor type
 * (agency when it names none).
 */
export function sendRegistration(
  req: Test,
  data: Record<string, unknown>,
  files: RegistrationFile[] = registrationFiles(
    (data.vendorType as VendorType | undefined) ?? 'AGENCY',
  ),
): Test {
  let out = req.field('data', JSON.stringify(data));
  for (const f of files) out = out.attach(f.field, f.bytes, f.name);
  return out;
}
