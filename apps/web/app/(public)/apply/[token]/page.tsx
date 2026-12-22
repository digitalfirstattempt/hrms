import type { Metadata } from "next";
import { ApplyPage } from "./_components/apply-form";

export const metadata: Metadata = {
  title: "Apply for this job",
  // The page is for people who were given the link, not for search results.
  robots: { index: false, follow: false },
};

/** The public job page (T-1645, FLOW-018 to FLOW-020, D-1190): no sign-in, no shell, the job and one form. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ApplyPage token={token} />;
}
