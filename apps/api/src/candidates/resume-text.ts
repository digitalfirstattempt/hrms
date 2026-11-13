import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import type { ResumeType } from './resume-file.js';

/** Most text read from one resume; a longer one is cut (the fields we look for are at the top). */
const TEXT_MAX = 20_000;

/**
 * The plain text of a resume, read with free open-source libraries (`unpdf` for PDF, `mammoth` for DOCX; T-1647).
 * Legacy `.doc` is not readable and a file that fails to open gives `null`: the recruiter fills the form by hand.
 */
export async function resumeText(
  buffer: Buffer,
  type: ResumeType,
): Promise<string | null> {
  try {
    if (type.extension === '.pdf') {
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const { text } = await extractText(pdf, { mergePages: true });
      return text.slice(0, TEXT_MAX);
    }
    if (type.extension === '.docx') {
      const { value } = await mammoth.extractRawText({ buffer });
      return value.slice(0, TEXT_MAX);
    }
  } catch {
    return null;
  }
  return null;
}
