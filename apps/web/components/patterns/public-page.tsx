import { Logo } from "@/components/shell/logo";

/**
 * The frame of a page opened from an agency's own link (T-2508, D-22508f): the agency's name above and below the form. The
 * name comes with the link's data, so while it loads, and for a link that is not valid, no name shows rather than a wrong one.
 */
export function PublicPage({ agencyName, purpose, children }: { agencyName: string | undefined; purpose: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-svh flex-col items-center gap-6 bg-muted px-4 py-10">
      <Logo withName={agencyName !== undefined} brand={{ name: agencyName ?? null, logoUrl: null }} />
      {children}
      <p className="text-xs text-muted-foreground">{agencyName === undefined ? purpose : `${agencyName} · ${purpose}`}</p>
    </main>
  );
}
