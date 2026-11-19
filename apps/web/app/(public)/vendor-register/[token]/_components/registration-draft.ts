import type { VendorType } from "@fa/shared";
import type { components } from "@/lib/api/schema";

export type RegistrationDraftData = components["schemas"]["VendorRegistrationDraftData"];

/** The text inputs of the registration form a saved form keeps, by input name (T-2150, D-2430). */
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

/** The resume token in a `#resume=<token>` fragment, or null. A fragment never reaches a server. */
export function resumeTokenFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, "")).get("resume");
  return token ? token : null;
}

/** The link a vendor keeps to come back: this page with the token in the fragment. */
export function resumeLink(origin: string, pathname: string, token: string): string {
  return `${origin}${pathname}#resume=${token}`;
}
