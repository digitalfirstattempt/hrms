/** A file size for people: "12 KB" (at least 1 KB), "1.5 MB" from one megabyte up. */
export function formatFileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const GB = 1024 * 1024 * 1024;

/** A storage figure such as a plan's cap: "512 KB", "250 MB", "1 GB". Round figures carry no trailing ".0". */
export function formatStorage(bytes: number): string {
  return bytes >= GB ? `${Number((bytes / GB).toFixed(1))} GB` : formatFileSize(bytes).replace(".0 MB", " MB");
}
