import type { Metadata } from "next";
import { VendorRegisterPage } from "./_components/vendor-register-form";

export const metadata: Metadata = {
  title: "Vendor registration",
  // The link is a secret: keep it out of search results and never send it on as a referrer.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The public vendor registration page (T-1905, D-1930): no sign-in, no shell, one form. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <VendorRegisterPage token={token} />;
}
