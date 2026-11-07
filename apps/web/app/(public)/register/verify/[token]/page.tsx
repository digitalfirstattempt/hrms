import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { VerifyCard } from "../../_components/verify-card";

export const metadata: Metadata = {
  title: "Confirm your email",
  // The link holds a secret: keep it out of search results and never send it on as a referrer.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The page an agency opens from its confirmation email (T-821, D-670). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <VerifyCard token={token} />
      <p className="text-xs text-muted-foreground">First Attempt HRMS</p>
    </main>
  );
}
