import type { Role } from "@fa/shared";

/** Human code, "CLI-0001". */
export function clientCode(code: number) {
  return `CLI-${String(code).padStart(4, "0")}`;
}

/**
 * Who may add, edit and archive clients and their contacts: the Owner and Managers (D-016). TL and
 * Accounts read only. This only hides buttons; the API enforces it.
 */
export function canWriteClients(role: Role) {
  return role === "BOSS" || role === "MANAGER";
}
