import type { Role } from "@fa/shared";
import type { Employee } from "./queries";

/**
 * Who may add, edit and archive requirements: the Owner and Managers (D-015). This only hides
 * buttons; the API enforces it.
 */
export function canWriteRequirements(role: Role) {
  return role === "BOSS" || role === "MANAGER";
}

/** Who may assign team leads and recruiters to a requirement: Owner, Managers and TLs (D-015). */
export function canAssignRequirements(role: Role) {
  return role === "BOSS" || role === "MANAGER" || role === "TL";
}

/**
 * The people `me` may put on a requirement, mirroring the API's `assignableScope` (D-015) so the
 * picker doesn't offer someone the API will refuse. Owner: any TL or recruiter. Manager: their
 * direct reports and their reports' reports. TL: themselves and their direct reports. Cosmetic only.
 */
export function assignableFor(me: { id: string; role: Role }, staff: Employee[]): Employee[] {
  switch (me.role) {
    case "BOSS":
      return staff;
    case "MANAGER": {
      const direct = new Set(staff.filter((p) => p.reportsTo?.id === me.id).map((p) => p.id));
      return staff.filter((p) => p.reportsTo && (p.reportsTo.id === me.id || direct.has(p.reportsTo.id)));
    }
    case "TL":
      return staff.filter((p) => p.id === me.id || p.reportsTo?.id === me.id);
    default:
      return [];
  }
}
