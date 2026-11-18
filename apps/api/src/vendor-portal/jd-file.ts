import { MAX_PAGE_SIZE } from '@fa/shared';
import { buildZip } from '../common/zip.js';

/** What a JD file says when the requirement has no job text. */
export const NO_JOB_TEXT =
  'No further details have been shared for this requirement yet.';

/**
 * The text of a job description download (T-705, D-051): the title, the client when the job shows
 * it (D-2151), the location when there is one, then the job text, as UTF-8 plain text with `\n` line
 * breaks. Only what the portal already shows; a fee never reaches this function.
 */
export function jdText(job: {
  title: string;
  clientName?: string | null;
  location: string | null;
  description: string | null;
}): string {
  const lines = [job.title];
  if (job.clientName) lines.push(`Client: ${job.clientName}`);
  if (job.location) lines.push(`Location: ${job.location}`);
  const body = job.description?.trim();
  lines.push('', body ? body.replace(/\r\n?/g, '\n') : NO_JOB_TEXT, '');
  return lines.join('\n');
}

/** A file name for the download: the title without path or control characters, plus `-JD.txt`. */
export function jdFileName(title: string): string {
  const spaced = [...title]
    .map((ch) =>
      ch.charCodeAt(0) < 0x20 || /[\\/:*?"<>|]/.test(ch) ? ' ' : ch,
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  // Cut by characters, not UTF-16 units: a cut inside an emoji would leave a lone surrogate, which
  // `encodeURIComponent` in the download header rejects.
  const base = [...spaced].slice(0, 120).join('').trim();
  return `${base || 'Job description'}-JD.txt`;
}

/** File name of the "Download all JDs" archive. */
export const JD_ZIP_FILE_NAME = 'Assigned-JDs.zip';

/**
 * Most jobs one archive holds. The same bound as a page of the list (`MAX_PAGE_SIZE`): beyond it
 * the vendor downloads job by job, so the query and the archive stay bounded.
 */
export const JD_ZIP_MAX = MAX_PAGE_SIZE;

/**
 * One archive with a text file per job (`jdText`, named by `jdFileName`). Two jobs with the same
 * title get " (2)", " (3)" before the extension so no file overwrites another. Only title,
 * location and job text go in, and the client's name only when the caller passes it (D-2151).
 */
export function jdZip(
  jobs: {
    title: string;
    clientName?: string | null;
    location: string | null;
    description: string | null;
  }[],
): Buffer {
  const used = new Set<string>();
  const entries = jobs.map((job) => {
    const name = jdFileName(job.title);
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n++) {
      unique = name.replace(/-JD\.txt$/, ` (${n})-JD.txt`);
    }
    used.add(unique.toLowerCase());
    return { name: unique, content: Buffer.from(jdText(job), 'utf8') };
  });
  return buildZip(entries);
}
