import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { VendorRegisterForm } from "./_components/vendor-register-form";

export const metadata: Metadata = {
  title: "Vendor registration",
  // The link is a secret: keep it out of search results and never send it on as a referrer.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The public vendor registration page (T-1905, D-1930): no sign-in, no shell, one form. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <VendorRegisterForm token={token} />
      <p className="text-xs text-muted-foreground">First Attempt · Vendor registration</p>
    </main>
  );
}
