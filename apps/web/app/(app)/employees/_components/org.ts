import { MANAGER_ASSIGNABLE_ROLES, REPORTS_TO, canManage, isOwner, type Role } from "@fa/shared";
import type { OrgNode } from "./queries";

/** Every node in the tree, parents before their reports. */
export function flattenTree(nodes: OrgNode[]): OrgNode[] {
  return nodes.flatMap((node) => [node, ...flattenTree(node.reports)]);
}

function findNode(nodes: OrgNode[], id: string): OrgNode | undefined {
  return flattenTree(nodes).find((node) => node.id === id);
}

/** Ids of everyone below `id` in the tree. */
export function idsBelow(tree: OrgNode[], id: string): Set<string> {
  const node = findNode(tree, id);
  return new Set(node ? flattenTree(node.reports).map((n) => n.id) : []);
}

/**
 * Who the signed-in user may edit, to hide controls they can't use. Mirrors `userEditScope` in the API,
 * which is the real check: the Owner edits everyone; a Manager the team leads and recruiters below them.
 */
export function editableIds(tree: OrgNode[], me: { id: string; role: Role }): Set<string> {
  if (isOwner(me.role)) return new Set(flattenTree(tree).map((n) => n.id));
  if (!canManage(me.role)) return new Set();
  const below = findNode(tree, me.id);
  if (!below) return new Set();
  return new Set(
    flattenTree(below.reports)
      .filter((n) => MANAGER_ASSIGNABLE_ROLES.some((role) => role === n.role))
      .map((n) => n.id),
  );
}

/**
 * People a `role` may report to, from the ones the signed-in user may place people under. Only the Owner and
 * Managers edit anyone (`editableIds`), so every other role gets none.
 */
export function managerOptions(
  tree: OrgNode[],
  me: { id: string; role: Role },
  role: Role,
  personId?: string,
): OrgNode[] {
  const expected = REPORTS_TO[role];
  if (!expected || !canManage(me.role)) return [];
  const allowed = editableIds(tree, me);
  const excluded = personId ? idsBelow(tree, personId).add(personId) : new Set<string>();
  return flattenTree(tree).filter(
    (n) => n.role === expected && (isOwner(me.role) || n.id === me.id || allowed.has(n.id)) && !excluded.has(n.id),
  );
}
