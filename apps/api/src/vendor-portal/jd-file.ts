/** What a JD file says when the requirement has no job text. */
export const NO_JOB_TEXT =
  'No further details have been shared for this requirement yet.';

/**
 * The text of a job description download (T-705, D-049): the title, the location when there is
 * one, then the job text, as UTF-8 plain text with `\n` line breaks. Only what the portal already
 * shows; a client or fee never reaches this function.
 */
export function jdText(job: {
  title: string;
  location: string | null;
  description: string | null;
}): string {
  const lines = [job.title];
  if (job.location) lines.push(`Location: ${job.location}`);
  const body = job.description?.trim();
  lines.push('', body ? body.replace(/\r\n?/g, '\n') : NO_JOB_TEXT, '');
  return lines.join('\n');
}

/** A file name for the download: the title without path or control characters, plus `-JD.txt`. */
export function jdFileName(title: string): string {
  const base = [...title]
    .map((ch) =>
      ch.charCodeAt(0) < 0x20 || /[\\/:*?"<>|]/.test(ch) ? ' ' : ch,
    )
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .trim();
  return `${base || 'Job description'}-JD.txt`;
}
