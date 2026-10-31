import { MANAGEMENT_ROLES, canManage, type Role } from "./roles.js";

/**
 * What kind of company property an asset is (T-774, F-053). Mirrors the Prisma enum `AssetType`.
 * `OTHER` is the escape hatch; the tag and notes say what it is.
 */
export const ASSET_TYPES = ["LAPTOP", "DESKTOP", "MONITOR", "MOBILE", "SIM_CARD", "HEADSET", "ACCESS_CARD", "OTHER"] as const;
export type AssetType = (typeof ASSET_TYPES)[number];

export const ASSET_TYPE_LABEL: Record<AssetType, string> = {
  LAPTOP: "Laptop",
  DESKTOP: "Desktop",
  MONITOR: "Monitor",
  MOBILE: "Mobile phone",
  SIM_CARD: "SIM card",
  HEADSET: "Headset",
  ACCESS_CARD: "Access card",
  OTHER: "Other",
};

/** Longest asset tag, serial number and notes (characters). */
export const ASSET_TAG_MAX = 40;
export const ASSET_SERIAL_MAX = 80;
export const ASSET_NOTES_MAX = 500;

/**
 * Roles that add and archive assets, and assign and take them back (T-774, D-105): the Owner, and a Manager for people in
 * their `userEditScope`. The API enforces both; the web app only hides the controls.
 */
export const ASSET_ROLES = MANAGEMENT_ROLES;

/** Add and archive assets, and assign or take back for the people the API's scope allows. */
export function canManageAssets(role: Role): boolean {
  return canManage(role);
}

/** May this user read the asset list of employee `employeeId`? The Owner and Managers (the API narrows a Manager to their scope with a 404), and everyone their own. */
export function canReadEmployeeAssets(user: { id: string; role: Role }, employeeId: string): boolean {
  return canManageAssets(user.role) || user.id === employeeId;
}
