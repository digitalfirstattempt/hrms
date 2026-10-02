import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findNavItem } from "@fa/shared";
import { NAV_ICONS } from "@/components/nav-icons";
import { EmptyState } from "@/components/patterns/empty-state";
import { PageHeader } from "@/components/patterns/page-header";

export function moduleMetadata(slug: string): Metadata {
  return { title: findNavItem(slug)?.title };
}

/** Placeholder for modules not built yet. Replace with the real page when the module's TODO task starts. */
export function ModulePlaceholder({ slug }: { slug: string }) {
  const item = findNavItem(slug);
  if (!item) notFound();
  return (
    <>
      <PageHeader title={item.title} description={item.purpose} />
      <EmptyState icon={NAV_ICONS[item.icon]} title="Coming soon" hint="This module is planned. Track progress in TODO.md." />
    </>
  );
}
