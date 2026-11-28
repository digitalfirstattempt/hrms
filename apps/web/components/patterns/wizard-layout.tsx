"use client";

import { ArrowLeft, ArrowRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Fragment, type MouseEvent, type ReactNode, type Ref } from "react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Stepper, type StepperStep } from "./stepper";

/** One step of a full-page wizard: the tab's title, one-line subtitle, icon and, once done, the value chosen in it. */
export type WizardStep = StepperStep & { icon: LucideIcon; subtitle: string };

/** "Step 2 of 4 · Candidate profile": the line over the progress bar. */
export function stepProgressText(current: number, steps: readonly { label: string }[]): string {
  const at = Math.min(Math.max(current, 0), Math.max(steps.length - 1, 0));
  return `Step ${at + 1} of ${steps.length} · ${steps[at]?.label ?? ""}`;
}

/** How far the flow is, 0 to 100: step 1 of 4 is 25, the last step 100. */
export function stepProgressPercent(current: number, total: number): number {
  if (total <= 0) return 0;
  const at = Math.min(Math.max(current, 0), total - 1);
  return Math.round(((at + 1) / total) * 100);
}

/** The primary button's text: `continueLabel` before the last step, `finalLabel` on it. */
export function primaryLabel(current: number, total: number, finalLabel: string, continueLabel = "Continue"): string {
  return current >= total - 1 ? finalLabel : continueLabel;
}

/**
 * The step problems still to show after an edit (T-2395): each one on screen (`shown`) that the step check still finds
 * (`now`), with the check's current sentence. A field that became valid loses its error at once; an edit never adds
 * an error the person has not been shown (those wait for Continue). Every wizard form calls it from its `onInput`.
 */
export function stillWrong(shown: Readonly<Record<string, string>>, now: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.keys(shown).flatMap((key) => (now[key] === undefined ? [] : [[key, now[key]]])));
}

/** A plain left click: the one a page may take over. A modified or middle click opens the link as the browser does. */
function plainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Tailwind width steps for the progress bar (no inline style, design-system rule). */
const WIDTHS = ["w-0", "w-1/12", "w-1/6", "w-1/4", "w-1/3", "w-5/12", "w-1/2", "w-7/12", "w-2/3", "w-3/4", "w-5/6", "w-11/12", "w-full"] as const;
/** The width class nearest to `percent` in twelfths. */
export function progressWidthClass(percent: number): string {
  const twelfths = Math.round((Math.min(Math.max(percent, 0), 100) / 100) * 12);
  return WIDTHS[twelfths] ?? "w-full";
}

/**
 * The full-page create wizard (T-2386, D-22386, spec PT-7, D-22384): breadcrumb, title and subtitle with "Back to
 * <list>"; the step tabs (`Stepper` tabs variant); a card with the step's icon, title, subtitle and "Step n of N · title"
 * over a thin progress bar, the step's fields as `children`; a footer with Cancel on the left and Previous, `extra`
 * actions and the primary button on the right; and a right panel (`HelperPanel` or `PinnedRecordCard`) that stacks under
 * the card on a phone.
 *
 * The primary button submits the form around the layout (the page wraps it in its `Form`), or calls `onContinue` when
 * that is given. It reads "Continue" until the last step, then `finalLabel` ("Add requirement").
 */
export function WizardLayout({
  breadcrumb,
  title,
  subtitle,
  back,
  onBack,
  steps,
  current,
  done,
  onSelect,
  reachable,
  headingRef,
  progressId = "wizard-progress",
  panel,
  onCancel,
  onPrevious,
  onContinue,
  continueLabel,
  finalLabel,
  pending = false,
  pendingLabel = "Saving…",
  extra,
  children,
}: {
  breadcrumb: readonly { label: string; href?: string }[];
  title: string;
  subtitle?: string;
  back: { label: string; href: string };
  /**
   * Runs instead of following the back link or a breadcrumb link (a plain click), with its href, so the page can ask
   * before it throws typed text away. Without it they are plain links.
   */
  onBack?: (href: string) => void;
  steps: readonly WizardStep[];
  current: number;
  done?: (index: number) => boolean;
  onSelect?: (index: number) => void;
  reachable?: (index: number) => boolean;
  /** Focus target after a step change; it carries `aria-describedby` to the progress line. */
  headingRef?: Ref<HTMLHeadingElement>;
  progressId?: string;
  panel?: ReactNode;
  onCancel: () => void;
  /** Shown as "Previous" from the second step on. */
  onPrevious?: () => void;
  /** Without it the primary button is the form's submit button. */
  onContinue?: () => void;
  /** The primary button before the last step ("Continue to review"); default "Continue". */
  continueLabel?: string;
  finalLabel: string;
  pending?: boolean;
  pendingLabel?: string;
  /** More footer actions before Previous (Save draft). */
  extra?: ReactNode;
  children: ReactNode;
}) {
  const step = steps[current];
  const Icon = step?.icon;
  const last = current >= steps.length - 1;
  const percent = stepProgressPercent(current, steps.length);
  const guard = (href: string) =>
    onBack
      ? (event: MouseEvent<HTMLAnchorElement>) => {
          if (!plainClick(event)) return;
          event.preventDefault();
          onBack(href);
        }
      : undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid min-w-0 gap-1">
          <Breadcrumb>
            <BreadcrumbList>
              {breadcrumb.map((crumb, index) => (
                <Fragment key={crumb.label}>
                  {index > 0 && <BreadcrumbSeparator />}
                  <BreadcrumbItem>
                    {crumb.href ? (
                      <BreadcrumbLink asChild>
                        <Link href={crumb.href} onClick={guard(crumb.href)}>
                          {crumb.label}
                        </Link>
                      </BreadcrumbLink>
                    ) : (
                      <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              ))}
            </BreadcrumbList>
          </Breadcrumb>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="max-w-2xl text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        <Link href={back.href} onClick={guard(back.href)} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {back.label}
        </Link>
      </div>

      <Stepper variant="tabs" label={`${title} steps`} steps={steps} current={current} done={done} onSelect={onSelect} reachable={reachable} />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start rounded-xl border bg-card">
          <div className="grid gap-3 border-b p-4 sm:p-6">
            <div className="flex items-start gap-3">
              {Icon && (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
                  <Icon className="size-5" aria-hidden />
                </span>
              )}
              <div className="grid min-w-0 gap-0.5">
                <h2 ref={headingRef} tabIndex={-1} aria-describedby={progressId} className="text-base font-semibold outline-none">
                  {step?.label}
                </h2>
                {step?.subtitle && <p className="text-sm text-muted-foreground">{step.subtitle}</p>}
              </div>
            </div>
            <div className="grid gap-1.5">
              <p id={progressId} className="text-xs text-muted-foreground">
                {stepProgressText(current, steps)}
              </p>
              <div className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <div className={cn("h-full rounded-full bg-primary transition-all", progressWidthClass(percent))} />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 p-4 sm:p-6">{children}</div>
          <div className="flex flex-col-reverse gap-2 border-t p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
              {extra}
              {current > 0 && onPrevious && (
                <Button type="button" variant="outline" onClick={onPrevious}>
                  <ArrowLeft aria-hidden /> Previous
                </Button>
              )}
              {/* Keyed by type (T-2405): Continue re-renders this button as Submit before the browser runs the click's
                  default action, so the same element would submit the form. A new key mounts a fresh element. */}
              <Button key={onContinue ? "continue" : "submit"} type={onContinue ? "button" : "submit"} onClick={onContinue} disabled={last && pending}>
                {last && pending ? pendingLabel : primaryLabel(current, steps.length, finalLabel, continueLabel)}
                {!last && <ArrowRight aria-hidden />}
              </Button>
            </div>
          </div>
        </section>
        {panel}
      </div>
    </div>
  );
}
