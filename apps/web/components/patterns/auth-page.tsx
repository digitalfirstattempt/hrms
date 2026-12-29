import { CircleCheck } from "lucide-react";
import { Logo } from "@/components/shell/logo";
import { ThemeToggle } from "@/components/shell/theme-toggle";

/**
 * The frame of a sign-in page (T-2566): the form on the right, and from `lg` a navy panel on the left that says what the
 * product does for the person signing in. On a phone only the form shows, under the logo. Staff and vendor sign-in use it.
 */
export function AuthPage({
  title,
  description,
  headline,
  intro,
  points,
  footer,
  children,
}: {
  /** The page's `h1`, above the form. */
  title: string;
  description: string;
  /** The panel's one-sentence promise. */
  headline: string;
  intro: string;
  /** Up to four short lines on what the person can do after signing in. */
  points: readonly string[];
  /** Links under the form, for example "Register your agency". */
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <aside className="relative hidden overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex lg:flex-col lg:justify-between xl:p-14">
        <div aria-hidden className="absolute -top-32 -right-32 size-96 rounded-full bg-sidebar-primary/25 blur-3xl" />
        <div aria-hidden className="absolute -bottom-40 -left-24 size-96 rounded-full bg-sidebar-accent blur-3xl" />
        <Logo className="relative text-sidebar-accent-foreground" />
        <div className="relative grid max-w-md gap-6">
          <div className="grid gap-3">
            <p className="text-3xl leading-tight font-semibold text-sidebar-accent-foreground">{headline}</p>
            <p className="text-base">{intro}</p>
          </div>
          <ul className="grid gap-3">
            {points.map((point) => (
              <li key={point} className="flex items-start gap-3">
                <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-sidebar-ring" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs">First Attempt HRMS</p>
      </aside>

      <main className="flex min-h-svh flex-col bg-background">
        <div className="flex items-center justify-between p-4 lg:justify-end">
          <Logo className="lg:hidden" />
          <ThemeToggle />
        </div>
        <div className="flex flex-1 items-center justify-center px-4 pt-4 pb-12">
          <div className="grid w-full max-w-sm gap-6">
            <div className="grid gap-1.5">
              <h1 className="text-2xl font-semibold">{title}</h1>
              <p className="text-muted-foreground">{description}</p>
            </div>
            <div className="rounded-xl border bg-card p-5 sm:p-6">{children}</div>
            {footer ? <div className="text-center text-xs text-muted-foreground">{footer}</div> : null}
          </div>
        </div>
      </main>
    </div>
  );
}
