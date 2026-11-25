/**
 * A client's own papers kept on file (T-2346, D-22346): PAN, incorporation certificate, address proof or anything else.
 * Many files per kind; archived, never deleted. The API's Prisma enum `ClientDocumentKind` uses this list.
 */
export const CLIENT_DOCUMENT_KINDS = ["PAN", "INCORPORATION", "ADDRESS_PROOF", "OTHER"] as const;
export type ClientDocumentKind = (typeof CLIENT_DOCUMENT_KINDS)[number];

export const CLIENT_DOCUMENT_KIND_LABEL: Record<ClientDocumentKind, string> = {
  PAN: "PAN",
  INCORPORATION: "Incorporation certificate",
  ADDRESS_PROOF: "Address proof",
  OTHER: "Other",
};

/** Longest document label. The API and the form read this one number. */
export const CLIENT_DOCUMENT_LABEL_MAX = 160;
