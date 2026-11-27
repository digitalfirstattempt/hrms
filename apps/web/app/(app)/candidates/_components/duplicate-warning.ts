import { candidateCode } from "@/lib/codes";
import type { DuplicateCheck } from "./queries";

/**
 * The sentence under the phone or email field when the check found it taken, or `null`. A match
 * is a candidate the caller can see; with none, another recruiter's candidate only set the flag.
 * Editing a candidate never warns about themselves.
 */
export function duplicateWarning(
  check: DuplicateCheck,
  field: "phone" | "email",
  value: string,
  selfId: string | undefined,
): string | null {
  const taken = field === "phone" ? check.phoneTaken : check.emailTaken;
  if (!taken) return null;
  const label = field === "phone" ? "phone number" : "email";
  const same = (m: DuplicateCheck["matches"][number]) =>
    field === "phone" ? m.phone === value.replace(/\D/g, "").slice(-10) : m.email === value.trim().toLowerCase();
  const match = check.matches.find(same);
  if (match) {
    if (match.id === selfId) return null;
    return `${match.name} (${candidateCode(match.code)}) already has this ${label}${match.archivedAt ? " and is archived" : ""}.`;
  }
  return `Another recruiter already has a candidate with this ${label}.`;
}
