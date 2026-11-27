import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import type { Crumb } from "./page-crumbs";
import { RouteTabs } from "./route-tabs";

type PageHeaderProps = {
  title: string;
  description?: string;
  /** Free actions (older pages, view switches). They sit after the export slot and before `primaryAction`. */
  actions?: ReactNode;
  /** Steps after "Home" (build them with `pageCrumbs`); leave out for no breadcrumb. */
  breadcrumb?: Crumb[];
  /** The action slots in their fixed order (PT-3): filters, period, export, then the one primary action at the end. */
  filters?: ReactNode;
  period?: ReactNode;
  exportMenu?: ReactNode;
  primaryAction?: ReactNode;
};

/**
 * Page header (PT-3, T-2384): optional breadcrumb "Home › Module › Page", title and description, then the actions in one
 * fixed order: `filters`, `period`, `exportMenu`, `actions`, `primaryAction`. Pages fill only the slots they need.
 * Under them sits the `RouteTabs` row on a page the nav lists as a tab (`NavItem.tabs`); pages pass nothing for it.
 */
export function PageHeader({ title, description, actions, breadcrumb, filters, period, exportMenu, primaryAction }: PageHeaderProps) {
  const slots = [filters, period, exportMenu, actions, primaryAction].filter((slot) => slot !== undefined && slot !== null && slot !== false);
  return (
    // `grid-cols-1` is `minmax(0, 1fr)`: an auto track grows to its widest child, so a row that scrolls inside itself
    // (a view switch, the route tabs) would widen the whole page on a phone instead (T-2388).
    <div className="mb-6 grid grid-cols-1 gap-2">
      {breadcrumb && breadcrumb.length > 0 && (
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link href="/dashboard">Home</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            {breadcrumb.map((crumb, i) => (
              <Fragment key={`${i}-${crumb.title}`}>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  {crumb.href && i < breadcrumb.length - 1 ? (
                    <BreadcrumbLink asChild>
                      <Link href={crumb.href}>{crumb.title}</Link>
                    </BreadcrumbLink>
                  ) : (
                    <BreadcrumbPage>{crumb.title}</BreadcrumbPage>
                  )}
                </BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList>
        </Breadcrumb>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0 sm:min-w-48 sm:flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {slots.length > 0 && (
          <div data-slot="page-actions" className="flex max-w-full min-w-0 flex-wrap items-center gap-2 sm:justify-end">
            {slots.map((slot, i) => (
              <Fragment key={i}>{slot}</Fragment>
            ))}
          </div>
        )}
      </div>
      {/* The tabs between the pages of this sub-area, when the nav gives the page a row (R-13, T-2393). */}
      <RouteTabs />
    </div>
  );
}
