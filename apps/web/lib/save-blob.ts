/** How long the object URL stays alive: Firefox and Safari can cancel or empty the file if it is revoked at once. */
const REVOKE_DELAY_MS = 40_000;

/** Hands a downloaded blob to the browser as a file named `fileName`. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
