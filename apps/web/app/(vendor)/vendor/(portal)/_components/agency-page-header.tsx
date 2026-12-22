"use client";

import { PageHeader } from "@/components/patterns/page-header";
import { useCurrentVendor } from "@/lib/vendor-session";

/** A portal page's header whose description names the vendor's agency (T-2508): `{agency}` in it becomes that agency's own name. */
export function AgencyPageHeader({ title, description }: { title: string; description: string }) {
  const { agencyName } = useCurrentVendor();
  return <PageHeader title={title} description={description.replaceAll("{agency}", agencyName)} />;
}
