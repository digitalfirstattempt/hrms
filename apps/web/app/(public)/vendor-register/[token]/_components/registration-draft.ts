import type { VendorType } from "@fa/shared";
import { ApiError } from "@/lib/api/errors";
import type { components } from "@/lib/api/schema";

export type RegistrationDraftData = components["schemas"]["VendorRegistrationDraftData"];

/**
 * The text inputs of the registration form a saved form keeps, by input name (T-2150, D-2430). An allow-list: the
 * identity, tax and bank numbers (T-2340, D-22340) are never in it, so a saved form never holds one.
 */
const DRAFT_TEXT_FIELDS = ["name", "city", "contactName", "contactPhone", "contactEmail", "gstin", "alternatePhone", "registeredAddress", "basePin"] as const;

/**
 * What a saved registration holds: the raw text as typed (empty inputs left out), the type, the base state and the
 * working rows with something in them. Nothing is checked; the API checks everything on Register.
 */
export function registrationDraftFrom(
  text: (name: string) => string,
  choices: { vendorType: VendorType; baseState: string; locations: readonly { city: string; state: string }[] },
): RegistrationDraftData {
  const typed = Object.fromEntries(DRAFT_TEXT_FIELDS.map((name) => [name, text(name)]).filter(([, value]) => value !== ""));
  const workingLocations = choices.locations.filter((r) => r.city.trim() || r.state).map((r) => ({ city: r.city.trim(), ...(r.state ? { state: r.state } : {}) }));
  return {
    ...typed,
    vendorType: choices.vendorType,
    ...(choices.baseState ? { baseState: choices.baseState } : {}),
    ...(workingLocations.length > 0 ? { workingLocations } : {}),
  };
}

/** What a save answers: the draft's token and expiry, and whether a new draft replaced one that was no longer open. */
export type DraftSaveResult<T> = T & { token: string; renewed: boolean };

/**
 * One save of the form so far (T-2150, D-2430). The first save creates a draft; a later one updates it by its token.
 * The draft this page writes to can stop being open while the page stays open (its 7 days ran out, it sat idle, or
 * the cleaner removed it), and the update then answers 404. Make a new draft and link then, so the vendor can still
 * save. A shared link that is itself no longer valid answers 404 on the create too, and that error is what shows.
 */
export async function saveRegistrationDraftWith<T extends { expiresAt: string }>(
  resumeToken: string | null,
  calls: { create: () => Promise<T & { token: string }>; update: (token: string) => Promise<T> },
): Promise<DraftSaveResult<T>> {
  if (resumeToken !== null) {
    try {
      return { ...(await calls.update(resumeToken)), token: resumeToken, renewed: false };
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      return { ...(await calls.create()), renewed: true };
    }
  }
  return { ...(await calls.create()), renewed: false };
}

/** The resume token in a `#resume=<token>` fragment, or null. A fragment never reaches a server. */
export function resumeTokenFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("resume");
  return token ? token : null;
}

/** The link a vendor keeps to come back: this page with the token in the fragment. */
export function resumeLink(origin: string, pathname: string, token: string): string {
  return `${origin}${pathname}#resume=${token}`;
}
