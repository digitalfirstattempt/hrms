import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { VendorRegisterForm } from "../../vendor-register/[token]/_components/vendor-register-form";

export const metadata: Metadata = {
  title: "Vendor registration",
  // The page is shared openly, but it is a form, not content: keep it out of search results.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The agency's always-on public vendor registration page (T-2049, D-2141): the shared-link form on a per-agency token. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <VendorRegisterForm kind="agency" token={token} />
      <p className="text-xs text-muted-foreground">First Attempt · Vendor registration</p>
    </main>
  );
}
