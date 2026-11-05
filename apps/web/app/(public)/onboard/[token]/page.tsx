import type { Metadata } from "next";
import { Logo } from "@/components/shell/logo";
import { OnboardingIntake } from "./_components/onboarding-intake";

export const metadata: Metadata = {
  title: "Company details",
  // The link is a secret: keep it out of search results and never send it on as a referrer.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** The public client onboarding page (T-830, F-097, D-324): no sign-in, no shell, one form. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo />
      <OnboardingIntake token={token} />
      <p className="text-xs text-muted-foreground">First Attempt · Client onboarding</p>
    </main>
  );
}
