import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findNavItem } from "@fa/shared";
import { ModulePlaceholderBody } from "@/components/patterns/module-placeholder-body";

export function moduleMetadata(slug: string): Metadata {
  return { title: findNavItem(slug)?.title };
}

/**
 * Placeholder for modules not built yet. Replace with the real page when the module's TODO task starts.
 * An unknown slug is a 404 here, on the server; the role check needs the session, so it runs in the client body (D-009).
 */
export function ModulePlaceholder({ slug }: { slug: string }) {
  if (!findNavItem(slug)) notFound();
  return <ModulePlaceholderBody slug={slug} />;
}
