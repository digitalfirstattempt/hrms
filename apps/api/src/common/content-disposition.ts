/**
 * A `Content-Disposition: attachment` value for this name: an ASCII-only `filename`
 * (anything else becomes `_`, quotes and backslashes too) plus the exact name as
 * RFC 5987 `filename*` for browsers that read it.
 */
export function attachmentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^A-Za-z0-9 ._()-]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
