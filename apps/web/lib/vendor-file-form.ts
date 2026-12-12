import type { VendorDocRequestKind } from "@fa/shared";

/** What the "Upload document" form of a vendor file collects (T-2461). */
export type VendorFileUpload = { file: File; kind: VendorDocRequestKind; title: string; note: string; expiresOn: string };

/** The multipart body of a vendor file upload, staff and portal alike: an empty note or expiry day is left out. */
export function vendorFileForm({ file, kind, title, note, expiresOn }: VendorFileUpload): FormData {
  const form = new FormData();
  form.append("kind", kind);
  form.append("title", title);
  if (note) form.append("note", note);
  if (expiresOn) form.append("expiresOn", expiresOn);
  form.append("file", file);
  return form;
}
