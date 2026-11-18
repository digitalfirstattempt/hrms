import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { InquiryForm } from "./_components/inquiry-form";

export const metadata: Metadata = {
  title: "Send an inquiry",
  // The form sits on the agency's website; the page itself is not content for search results.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The agency's public website inquiry form (T-1692, D-2251): no sign-in, no shell, one form. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <InquiryForm token={token} />
      <p className="text-xs text-muted-foreground">First Attempt · Hiring inquiry</p>
    </main>
  );
}
