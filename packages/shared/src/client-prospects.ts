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

/**
 * Who made the proposal (T-1693, D-2250; FLOW-008 "proposal received/sent or outbound prospect"): the prospect sent
 * the agency one, or the agency sent one to the prospect. The API's Prisma enum `ProspectProposalDirection` uses it.
 */
export const PROSPECT_PROPOSAL_DIRECTIONS = ["RECEIVED", "SENT"] as const;
export type ProspectProposalDirection = (typeof PROSPECT_PROPOSAL_DIRECTIONS)[number];

export const PROSPECT_PROPOSAL_DIRECTION_LABEL: Record<ProspectProposalDirection, string> = {
  RECEIVED: "Received from them",
  SENT: "Sent by us",
};

/**
 * The agency's public website inquiry form (T-1692, D-2251): `<CLIENT_INQUIRY_PUBLIC_PATH>/<token>` on the web app.
 * The token is the credential; the agency is the token's, never a value in the form.
 */
export const CLIENT_INQUIRY_PUBLIC_PATH = "/inquire";
