/**
 * Client prospects and inquiries (T-1641, D-1641; Excel FLOW-008 to FLOW-010). A prospect is a company the
 * agency hopes to win as a client; it moves through `CLIENT_PROSPECT_STAGES` and a won one becomes a client.
 * An inquiry is a raw message from a source; it is routed to a person by a per-source rule and starts a
 * prospect. The API's Prisma enums `ClientProspectStage` and `InquirySource` use these lists.
 */
export const CLIENT_PROSPECT_STAGES = ["NEW", "CONTACTED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as const;
export type ClientProspectStage = (typeof CLIENT_PROSPECT_STAGES)[number];

export const CLIENT_PROSPECT_STAGE_LABEL: Record<ClientProspectStage, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  PROPOSAL: "Proposal",
  NEGOTIATION: "Negotiation",
  WON: "Won",
  LOST: "Lost",
};

export const INQUIRY_SOURCES = ["WEBSITE", "REFERRAL", "MANUAL", "OTHER"] as const;
export type InquirySource = (typeof INQUIRY_SOURCES)[number];

export const INQUIRY_SOURCE_LABEL: Record<InquirySource, string> = {
  WEBSITE: "Website",
  REFERRAL: "Referral",
  MANUAL: "Manual",
  OTHER: "Other",
};

/** Longest inquiry message and prospect note; the API enforces it and the forms state it. */
export const CLIENT_PROSPECT_TEXT_MAX = 2000;
