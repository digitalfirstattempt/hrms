import { canManage, type Role } from "@fa/shared";

/**
 * Who may add, edit and archive clients and their contacts: the Owner and Managers (D-016). TL and
 * Accounts read only. This only hides buttons; the API enforces it.
 */
export function canWriteClients(role: Role) {
  return canManage(role);
}
