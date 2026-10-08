import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ROLE_LABEL, canAccess, findNavItem } from "@fa/shared";
import { Lock } from "lucide-react";
import { NAV_ICONS } from "@/components/nav-icons";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";
import { getRole } from "@/lib/role.server";

export function moduleMetadata(slug: string): Metadata {
  return { title: findNavItem(slug)?.title };
}

/** Placeholder for modules not built yet. Replace with the real page when the module's TODO task starts. */
export async function ModulePlaceholder({ slug }: { slug: string }) {
  const role = await getRole();
  const item = findNavItem(slug, role);
  if (!item) notFound();
  if (!canAccess(role, item)) {
    return (
      <EmptyState icon={Lock} title="No access" hint={`${ROLE_LABEL[role]} can't open ${item.title}. Switch role from the user menu to preview it.`} />
    );
  }
  return (
    <>
      <PageHeader title={item.title} description={item.purpose} />
      <EmptyState icon={NAV_ICONS[item.icon]} title="Coming soon" hint="This module is planned. Track progress in TODO.md." />
    </>
  );
}
