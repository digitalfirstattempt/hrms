"use client";

import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { useCurrentUser } from "@/lib/session";

/** Body of `ModulePlaceholder`: "No access" for a role that can't open the module, else "Coming soon". */
export function ModulePlaceholderBody({ slug }: { slug: string }) {
  const { role } = useCurrentUser();
  const item = findNavItem(slug, role);
  if (!item) return null;
  if (!canAccess(role, item)) {
    return (
      <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[role]} can't open ${item.title}. Ask your manager if you need it.`} />
    );
  }
  return (
    <>
      <PageHeader title={item.title} description={item.purpose} />
      <EmptyState icon={NAV_ICONS[item.icon]} title="Coming soon" hint="This module is planned. Track progress in TODO.md." />
    </>
  );
}
