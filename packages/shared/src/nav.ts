import { ASSISTANT_ROLES } from "./assistant.js";
import { AGENCY_REGISTRATION_ROLES } from "./agency-registration.js";
import { AGENCY_BILLING_ROLES, PLATFORM_BILLING_ROLES } from "./platform-billing.js";
import { USAGE_ANALYTICS_ROLES } from "./usage-analytics.js";
import { AUDIT_ROLES } from "./audit.js";
import { SALARY_ROLES } from "./employees.js";
import { SLA_READ_ROLES } from "./sla.js";
import { SUBSCRIPTION_ROLES } from "./subscription.js";
import { TIMESHEET_READ_ROLES } from "./timesheets.js";
import { COST_SHEET_READ_ROLES } from "./payroll-cost-sheet.js";
import { JOINING_WRITE_ROLES } from "./joinings.js";
import { MY_PERFORMANCE_ROLES } from "./performance.js";
import { SUPPORT_REQUEST_ROLES } from "./support-requests.js";
import { CLIENT_ONBOARDING_ROLES } from "./client-onboarding.js";
import { RENEWAL_READ_ROLES } from "./client-renewals.js";
import { INVOICE_WRITE_ROLES } from "./invoices.js";
import type { PermissionAction, PermissionModule } from "./permissions.js";
import { VENDOR_BROADCAST_ROLES } from "./vendor-broadcasts.js";
import { VENDOR_ONBOARDING_READ_ROLES } from "./vendor-onboarding.js";
import { VENDOR_REGISTRATION_ROLES } from "./vendor-registration.js";
import { LEADERSHIP_TL_ACCOUNTS as LEADERSHIP_TL_ACCOUNTS_ROLES, MANAGEMENT_ROLES, RECRUITING_ROLES, type Role } from "./roles.js";

/** Icon names are lucide-react component names; apps/web maps them to components. */
export type NavIcon =
  | "LayoutDashboard" | "Building2" | "ClipboardList" | "Users" | "CalendarDays" | "UserCheck" | "PhoneCall"
  | "Magnet" | "Handshake" | "IdCard" | "CalendarClock" | "ListChecks" | "Trophy"
  | "FileText" | "Wallet" | "Receipt" | "Banknote"
  | "Megaphone" | "MessageSquareText" | "MessagesSquare" | "BarChart3" | "Sparkles" | "Settings"
  | "ScrollText" | "Activity" | "ShieldCheck" | "Timer" | "Landmark" | "CreditCard" | "LifeBuoy";

export interface NavItem {
  /** Path below the app root, without the leading slash. A child may carry a query (`interviews?when=LINEUP`). */
  slug: string;
  title: string;
  icon: NavIcon;
  /** One-line purpose, shown on the page header and empty state. */
  purpose: string;
  /** Roles that can open this module. Omitted = every role. Row-level limits (own/team) are enforced by the API. */
  roles?: Role[];
  /** Per-role title, e.g. "My team" for a TL. Falls back to `title`. */
  labels?: Partial<Record<Role, string>>;
  /**
   * The module's sub-pages, shown as sidebar children (one level only, T-2370, D-22370). The first child is the module's
   * first page and repeats the parent's slug. Each child repeats the role gating its page had in the header view switch.
   */
  children?: NavItem[];
  /** A child also gated by a permission (`useCan(module, action)`), applied by the web shell. The API still decides. */
  permission?: readonly [PermissionModule, PermissionAction];
  /** Like `permission`, for a page made of several modules: shown while the person holds at least one of them. */
  anyPermission?: readonly (readonly [PermissionModule, PermissionAction])[];
  /**
   * The pages of one sub-area, shown as a row of tabs in the page and not as sidebar children (R-13, T-2393, D-22393).
   * The first tab repeats the item's slug. Each tab keeps the role and permission gating of its page. A tab is a path,
   * never a query. The first page's permission goes on its tab, not on the item: the shell then opens the item on the
   * first tab that is left, and drops it when none is.
   */
  tabs?: NavItem[];
}

export interface NavSection {
  title: string;
  items: NavItem[];
  /** The label opens and closes the section in the sidebar (R-11): every section except Overview. */
  collapsible?: boolean;
}

// Who can open which module. Matches the role sidebars in the Figma file (docs/design/figma-plugin/smoke.mjs MENUS),
// except Attendance and Announcements, which every employee needs, and Employees, which every signed-in user may
// read (T-401, D-013; only BOSS and MANAGER edit, enforced by the API), and Payroll, which shows salaries and so
// follows SALARY_ROLES (T-504, D-027).
const LEADERSHIP: Role[] = [...MANAGEMENT_ROLES];
const RECRUITING: Role[] = [...RECRUITING_ROLES];
const LEADERSHIP_TL: Role[] = [...LEADERSHIP, "TL"];
const LEADERSHIP_TL_ACCOUNTS: Role[] = [...LEADERSHIP_TL_ACCOUNTS_ROLES];
const LEADERSHIP_ACCOUNTS: Role[] = [...LEADERSHIP, "ACCOUNTS"];
const INVOICE_WRITERS: Role[] = [...INVOICE_WRITE_ROLES];

/** The sidebar follows the steps of the work (R-1, docs/specs/ui-simplification.md section 5). */
export const NAV: NavSection[] = [
  {
    title: "Overview",
    items: [
      { slug: "dashboard", title: "Dashboard", icon: "LayoutDashboard", purpose: "Today's numbers for your role: openings, submissions, interviews and joinings." },
    ],
  },
  {
    title: "Business",
    collapsible: true,
    items: [
      {
        slug: "clients", title: "Clients", icon: "Building2", purpose: "Companies you hire for, their contacts, agreements and commercial terms.", roles: LEADERSHIP_TL_ACCOUNTS,
        children: [
          { slug: "clients", title: "All clients", icon: "Building2", purpose: "Companies you hire for, their contacts, agreements and commercial terms.", roles: LEADERSHIP_TL_ACCOUNTS },
          // A Recruiter has no client list and sees only the inquiries routed to it (T-2116, D-2312): navForRole promotes this child for it.
          { slug: "clients/prospects", title: "Client leads", icon: "Building2", purpose: "Client inquiries and the prospects they started.", roles: [...LEADERSHIP_TL_ACCOUNTS, "RECRUITER"] },
          { slug: "clients/onboarding", title: "Onboarding", icon: "Building2", purpose: "Client self-onboarding links and the submissions to review.", roles: [...CLIENT_ONBOARDING_ROLES] },
          { slug: "clients/renewals", title: "Renewals", icon: "Building2", purpose: "Agreements up for renewal and rate escalations.", roles: [...RENEWAL_READ_ROLES], anyPermission: [["client_agreements", "view"], ["client_rate_escalations", "view"]] },
        ],
      },
      {
        slug: "requirements", title: "Requirements", icon: "ClipboardList", purpose: "Open job requirements from clients, assigned to team leads and recruiters.", roles: RECRUITING, labels: { RECRUITER: "My requirements" },
        children: [
          { slug: "requirements", title: "All requirements", icon: "ClipboardList", purpose: "Open job requirements from clients, assigned to team leads and recruiters.", roles: RECRUITING, labels: { RECRUITER: "My requirements" } },
          // Every aligned candidate of one client with the client form answers (T-2465, Book1 REQUIREMENTS).
          { slug: "requirements/client-tracker", title: "Client tracker", icon: "ClipboardList", purpose: "Every candidate aligned to a client's jobs, with the client form filled for them.", roles: RECRUITING, permission: ["requirements", "view"] },
        ],
      },
    ],
  },
  {
    title: "Hiring",
    collapsible: true,
    items: [
      { slug: "follow-ups", title: "Follow-ups", icon: "PhoneCall", purpose: "Calls and WhatsApp follow-ups due today, tomorrow and overdue.", roles: ["RECRUITER"] },
      { slug: "candidates", title: "Candidates", icon: "Users", purpose: "Candidate database, profiles and the pipeline board from interested to joined.", roles: RECRUITING },
      { slug: "candidates/applications", title: "Applications", icon: "ClipboardList", purpose: "Job applications from the careers page and job portals, waiting to be screened.", roles: RECRUITING },
      { slug: "candidates/partner-applications", title: "Partner applications", icon: "Handshake", purpose: "Candidates put forward by partner vendors, waiting for your review.", roles: RECRUITING },
      {
        slug: "interviews", title: "Lineups", icon: "CalendarDays", purpose: "Interview calendar, scheduling and reminders.", roles: RECRUITING,
        children: [
          { slug: "interviews", title: "Interviews", icon: "CalendarDays", purpose: "Interview calendar, scheduling and reminders.", roles: RECRUITING },
          // Renamed from "Line-up sheet" (T-2471, D-22475 line 11): "Lineups" is the post-interview page below.
          { slug: "interviews?when=LINEUP", title: "Day sheet", icon: "CalendarDays", purpose: "The day's line-up of candidates going to interviews.", roles: RECRUITING },
          // After the interview (T-2471, Book1 LINEUPS): outcome, DOJ, emp ID, LWD, both remarks and payout.
          { slug: "lineups", title: "Lineups", icon: "ClipboardList", purpose: "Candidates after the interview: outcome, joining, remarks and payout.", roles: RECRUITING },
          // The last two steps of the hiring flow (R-12). Accounts does not open Joinings, which was always empty for it (T-2487): it bills from Billing due.
          { slug: "candidates/selected", title: "Selected", icon: "UserCheck", purpose: "Candidates selected by the client, waiting for an offer and a joining date.", roles: RECRUITING },
          { slug: "joinings", title: "Joinings", icon: "UserCheck", purpose: "Selected candidates, offer letters and joining dates.", roles: [...JOINING_WRITE_ROLES] },
        ],
      },
      {
        slug: "leads", title: "Sourcing", icon: "Magnet", purpose: "Raw leads from job portals and referrals, waiting to be screened.", roles: LEADERSHIP_TL, labels: { TL: "Leads & data log" },
        children: [
          { slug: "leads", title: "Leads", icon: "Magnet", purpose: "Raw leads from job portals and referrals, waiting to be screened.", roles: LEADERSHIP_TL },
          { slug: "leads/channels", title: "Channels", icon: "Magnet", purpose: "How each sourcing channel performs.", roles: LEADERSHIP_TL },
          { slug: "leads/data-log", title: "Data log", icon: "Magnet", purpose: "The Team Lead's daily data log.", roles: LEADERSHIP_TL },
        ],
      },
      {
        slug: "vendors", title: "Vendors", icon: "Handshake", purpose: "Partner agencies that share candidates, with their submissions and payouts.", roles: LEADERSHIP_ACCOUNTS,
        children: [
          { slug: "vendors", title: "All vendors", icon: "Handshake", purpose: "Partner agencies that share candidates, with their submissions and payouts.", roles: LEADERSHIP_ACCOUNTS },
          { slug: "vendors/onboarding", title: "Onboarding", icon: "Handshake", purpose: "Where each new vendor is in onboarding.", roles: [...VENDOR_ONBOARDING_READ_ROLES], permission: ["vendor_onboarding", "view"] },
          { slug: "vendors/registration-links", title: "Registration links", icon: "Handshake", purpose: "Links that let a vendor register itself.", roles: [...VENDOR_REGISTRATION_ROLES], permission: ["vendor_registration_links", "view"] },
          { slug: "vendors/performance", title: "Performance", icon: "Handshake", purpose: "Submissions, selections and joinings per vendor.", roles: LEADERSHIP_ACCOUNTS },
          { slug: "vendors/statement", title: "Statement", icon: "Handshake", purpose: "A vendor's statement of payouts and payments.", roles: LEADERSHIP_ACCOUNTS, permission: ["vendor_statement", "view"] },
          { slug: "vendors/tickets", title: "Tickets", icon: "Handshake", purpose: "Support tickets raised by vendors.", roles: LEADERSHIP_ACCOUNTS, permission: ["vendor_tickets", "view"] },
          // The page refuses Accounts, so the child is not offered to it.
          { slug: "vendors/broadcasts", title: "Broadcasts", icon: "Handshake", purpose: "Job broadcasts sent to vendors.", roles: [...VENDOR_BROADCAST_ROLES], permission: ["vendor_broadcasts", "view"] },
        ],
      },
      { slug: "mapped-vendors", title: "Mapped vendors", icon: "Handshake", purpose: "Partner agencies mapped to you, with their submissions, interviews, selections and joinings.", roles: ["RECRUITER"] },
    ],
  },
  {
    title: "People",
    collapsible: true,
    items: [
      { slug: "employees", title: "Employees", icon: "IdCard", purpose: "Your internal team: profiles, roles and reporting lines.", labels: { TL: "My team" } },
      {
        slug: "attendance", title: "Attendance", icon: "CalendarClock", purpose: "Check-ins, shifts, leaves and attendance reports.",
        children: [
          { slug: "attendance", title: "Attendance", icon: "CalendarClock", purpose: "Check-ins, shifts, leaves and attendance reports." },
          { slug: "timesheets", title: "Timesheets", icon: "ClipboardList", purpose: "Monthly attendance of employees deployed at clients: record it, verify it, then record the client's approval with evidence.", roles: [...TIMESHEET_READ_ROLES], permission: ["timesheets", "view"] },
        ],
      },
      { slug: "tasks", title: "Tasks & meetings", icon: "ListChecks", purpose: "Assign daily tasks, schedule meetings and follow-ups.", roles: RECRUITING, labels: { RECRUITER: "Tasks" } },
      {
        slug: "performance", title: "Performance", icon: "Trophy", purpose: "Monthly targets, the leaderboard and rewards for the team.", roles: RECRUITING, labels: { RECRUITER: "Targets & rewards" },
        children: [
          { slug: "performance", title: "Performance", icon: "Trophy", purpose: "Monthly targets, the leaderboard and rewards for the team.", roles: RECRUITING, labels: { RECRUITER: "Targets & rewards" } },
          { slug: "my-performance", title: "My performance", icon: "Activity", purpose: "Your own month: your funnel by stage, your day-by-day activity and where you are strong or weak against your team.", roles: [...MY_PERFORMANCE_ROLES] },
          // Accounts opens Incentives but not Performance: navForRole gives it as its own entry.
          { slug: "incentives", title: "Incentives", icon: "Wallet", purpose: "Incentive rules, what each person has earned, approval and payout.", roles: ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"], labels: { RECRUITER: "My incentives", TL: "Team incentives" }, permission: ["incentives", "view"] },
        ],
      },
    ],
  },
  {
    title: "Finance",
    collapsible: true,
    items: [
      {
        slug: "invoices", title: "Invoices", icon: "FileText", purpose: "Raise invoices to clients for successful joinings.", roles: LEADERSHIP_ACCOUNTS,
        children: [
          // A sidebar child is a sub-area; the pages inside it are tabs in the page (R-13).
          {
            slug: "invoices", title: "Invoices", icon: "FileText", purpose: "Raise invoices to clients for successful joinings.", roles: LEADERSHIP_ACCOUNTS,
            tabs: [
              { slug: "invoices", title: "All", icon: "FileText", purpose: "Raise invoices to clients for successful joinings.", roles: LEADERSHIP_ACCOUNTS },
              { slug: "invoices/drafts", title: "Drafts", icon: "FileText", purpose: "Draft invoices waiting for approval.", roles: LEADERSHIP_ACCOUNTS, permission: ["invoice_drafts", "view"] },
              { slug: "invoices/billing-due", title: "Billing due", icon: "FileText", purpose: "Placements still to bill.", roles: LEADERSHIP_ACCOUNTS },
            ],
          },
          {
            slug: "invoices/collections", title: "Collections", icon: "FileText", purpose: "Follow-up on unpaid invoices.", roles: LEADERSHIP_ACCOUNTS,
            tabs: [
              { slug: "invoices/collections", title: "Collections", icon: "FileText", purpose: "Follow-up on unpaid invoices.", roles: LEADERSHIP_ACCOUNTS, permission: ["collections", "view"] },
              { slug: "invoices/receivables-aging", title: "Receivables aging", icon: "FileText", purpose: "What clients owe, by age.", roles: LEADERSHIP_ACCOUNTS },
              { slug: "invoices/disputes", title: "Disputes", icon: "FileText", purpose: "Billing disputes and adjustments.", roles: LEADERSHIP_ACCOUNTS, permission: ["billing_disputes", "view"] },
              { slug: "invoices/write-offs", title: "Write-offs", icon: "FileText", purpose: "Write-offs waiting for approval.", roles: LEADERSHIP_ACCOUNTS, permission: ["write_offs", "view"] },
            ],
          },
          {
            slug: "invoices/notes", title: "Notes & deposits", icon: "FileText", purpose: "Credit and debit notes against invoices, and client deposits.", roles: LEADERSHIP_ACCOUNTS,
            tabs: [
              { slug: "invoices/notes", title: "Credit & debit notes", icon: "FileText", purpose: "Credit and debit notes against invoices.", roles: LEADERSHIP_ACCOUNTS, permission: ["invoice_notes", "view"] },
              { slug: "invoices/deposits", title: "Deposits", icon: "FileText", purpose: "Client deposits and advances.", roles: LEADERSHIP_ACCOUNTS, permission: ["client_deposits", "view"] },
            ],
          },
          {
            slug: "invoices/staffing", title: "Staffing", icon: "FileText", purpose: "The monthly payroll staffing invoices.", roles: INVOICE_WRITERS,
            tabs: [
              { slug: "invoices/staffing", title: "One client", icon: "FileText", purpose: "The monthly payroll staffing invoice for one client.", roles: INVOICE_WRITERS },
              { slug: "invoices/staffing/bulk", title: "All clients", icon: "FileText", purpose: "The monthly payroll staffing invoices for every client at once.", roles: INVOICE_WRITERS },
            ],
          },
          { slug: "invoices/accounting-export", title: "Accounting export", icon: "FileText", purpose: "Export invoices and payments for the books.", roles: LEADERSHIP_ACCOUNTS, permission: ["accounting", "export"] },
        ],
      },
      { slug: "payments", title: "Payments", icon: "Wallet", purpose: "Record client payments, track what is outstanding and pay vendors.", roles: LEADERSHIP_ACCOUNTS },
      { slug: "expenses", title: "Expenses", icon: "Receipt", purpose: "Log and approve business expenses.", roles: LEADERSHIP_ACCOUNTS },
      {
        slug: "payroll", title: "Payroll", icon: "Banknote", purpose: "Run monthly payroll from each employee's salary and download payslips.", roles: [...SALARY_ROLES],
        children: [
          { slug: "payroll", title: "Payroll", icon: "Banknote", purpose: "Run monthly payroll from each employee's salary and download payslips.", roles: [...SALARY_ROLES] },
          // A Manager opens the cost sheet but not Payroll: navForRole gives it "Cost sheet" as its own entry with the two pages below.
          { slug: "cost-sheet", title: "Cost sheet", icon: "Banknote", purpose: "What payroll cost each month for the people deployed at each client site: pay, benefits, adjustments and employer contributions.", roles: [...COST_SHEET_READ_ROLES] },
          { slug: "cost-sheet/profitability", title: "Profitability", icon: "Banknote", purpose: "Client-wise profitability of deployed staff.", roles: [...COST_SHEET_READ_ROLES] },
          { slug: "cost-sheet/funding", title: "Funding", icon: "Banknote", purpose: "The funding tracker for payroll.", roles: [...COST_SHEET_READ_ROLES] },
        ],
      },
    ],
  },
  {
    title: "More",
    collapsible: true,
    items: [
      { slug: "announcements", title: "Announcements", icon: "Megaphone", purpose: "Share news and updates with the people who report to you." },
      { slug: "policies", title: "Policies", icon: "ScrollText", purpose: "Read the company policies and confirm you have read each version." },
      { slug: "feedback", title: "Daily feedback", icon: "MessageSquareText", purpose: "End-of-day updates from recruiters, reviewed by their team lead, manager or the owner.", roles: RECRUITING, permission: ["feedback", "view"] },
      { slug: "chat", title: "Chat", icon: "MessagesSquare", purpose: "Company chat for quick questions and updates." },
      { slug: "my-payslips", title: "My payslips", icon: "Banknote", purpose: "Your own payslips for each month, to download as PDF.", roles: ["MANAGER", "TL", "RECRUITER"] },
      { slug: "support", title: "Support", icon: "LifeBuoy", purpose: "Ask the platform for help with your account, plan or something that is broken, and follow each request to its answer.", roles: [...SUPPORT_REQUEST_ROLES] },
      { slug: "reports", title: "Reports", icon: "BarChart3", purpose: "Recruitment performance and finance reports you can filter and export.", roles: LEADERSHIP_TL_ACCOUNTS },
      { slug: "sla", title: "SLA tracker", icon: "Timer", purpose: "Interview feedback, shortlist and joining turnaround against the SLA, with breaches.", roles: [...SLA_READ_ROLES] },
      { slug: "audit", title: "Audit Center", icon: "ShieldCheck", purpose: "A read-only record of who changed, approved or opened what, across the app.", roles: [...AUDIT_ROLES] },
      { slug: "usage-analytics", title: "Usage analytics", icon: "Activity", purpose: "How much of your plan you use: seats, storage, AI and API calls by month, and which modules your team used in the last 30 days.", roles: [...USAGE_ANALYTICS_ROLES] },
      { slug: "ai", title: "AI assistant", icon: "Sparkles", purpose: "Ask questions about your data, match candidates and draft messages.", roles: [...ASSISTANT_ROLES] },
      { slug: "subscription", title: "Subscription", icon: "CreditCard", purpose: "Your agency's plan: trial, upgrade or downgrade, renewal and cancellation.", roles: [...SUBSCRIPTION_ROLES] },
      { slug: "plan-billing", title: "Plan billing", icon: "Receipt", purpose: "What the platform has billed your agency for its plan: invoices with GST, payments and the history.", roles: [...AGENCY_BILLING_ROLES] },
    ],
  },
  {
    title: "Platform",
    collapsible: true,
    items: [
      { slug: "platform-dashboard", title: "Platform overview", icon: "BarChart3", purpose: "Agencies, trial and subscription health, recurring revenue and plans about to expire, across every agency.", roles: [...AGENCY_REGISTRATION_ROLES] },
      { slug: "agency-registrations", title: "Agency requests", icon: "Landmark", purpose: "Staffing agencies that signed up: review each request, then approve it into a new workspace or reject it.", roles: [...AGENCY_REGISTRATION_ROLES] },
      { slug: "platform-billing", title: "Platform billing", icon: "CreditCard", purpose: "Bill agencies for their subscription period, record the payments they make and read each agency's transaction history.", roles: [...PLATFORM_BILLING_ROLES] },
      { slug: "platform-usage", title: "Agency usage", icon: "Activity", purpose: "Seats, storage, AI and API calls and feature adoption of each agency, with a drill-down per agency.", roles: [...USAGE_ANALYTICS_ROLES] },
      { slug: "platform-admins", title: "Platform admins", icon: "ShieldCheck", purpose: "Who runs the platform: grant or take away platform admin from an Owner of the platform agency, and read every change.", roles: [...AGENCY_REGISTRATION_ROLES] },
      { slug: "platform-notifications", title: "Notification events", icon: "Settings", purpose: "Switch each bell notification on or off for every agency. Required notices stay on.", roles: [...AGENCY_REGISTRATION_ROLES] },
      { slug: "platform-vendor-agreement", title: "Vendor agreement", icon: "ScrollText", purpose: "Publish a new version of the vendor agreement every agency's vendors accept. Each vendor accepts the new version before putting candidates forward.", roles: [...AGENCY_REGISTRATION_ROLES] },
    ],
  },
];

/**
 * The sections each role sees open on first load (R-11, T-2393, D-22393). Overview is always open and has no toggle;
 * More and Platform start closed for everyone. The sidebar keeps a section open while the page is inside it and
 * remembers the user's own choice.
 */
export const DEFAULT_OPEN_SECTIONS: Record<Role, readonly string[]> = {
  BOSS: ["Business", "Hiring"],
  MANAGER: ["Business", "Hiring"],
  TL: ["Business", "Hiring", "People"],
  RECRUITER: ["Business", "Hiring", "People"],
  ACCOUNTS: ["Business", "Hiring", "Finance"],
};

/** Whether the role sees the section open before it has made a choice. A section without a toggle is always open. */
export function sectionOpenByDefault(role: Role, title: string): boolean {
  const section = NAV.find((s) => s.title === title);
  return !section?.collapsible || DEFAULT_OPEN_SECTIONS[role].includes(title);
}

export const NAV_FOOTER: NavItem[] = [
  { slug: "settings", title: "Settings", icon: "Settings", purpose: "Everyone sees their profile and changes their password here. The Owner also sets company details, leave, shifts, payroll and the agency's rules." },
];

const TOP_ITEMS: NavItem[] = NAV.flatMap((s) => s.items);
const CHILD_ITEMS: NavItem[] = TOP_ITEMS.flatMap((i) => i.children ?? []).filter((c) => !TOP_ITEMS.some((i) => i.slug === c.slug));
const TAB_ITEMS: NavItem[] = [...TOP_ITEMS, ...TOP_ITEMS.flatMap((i) => i.children ?? [])]
  .flatMap((i) => i.tabs ?? [])
  .filter((t) => ![...TOP_ITEMS, ...CHILD_ITEMS].some((i) => i.slug === t.slug));

/**
 * Every item, parents first, then the children whose slug no parent has, then the tab pages whose slug no parent or
 * child has, then the footer. A child that repeats its parent's slug (the module's first page) and a tab that repeats
 * its sub-area's slug are left out, so `findNavItem` of a module slug returns the module and of a sub-area its child.
 */
export const ALL_NAV_ITEMS: NavItem[] = [...TOP_ITEMS, ...CHILD_ITEMS, ...TAB_ITEMS, ...NAV_FOOTER];

/** Item with the title the role sees. */
function forRole(role: Role, item: NavItem): NavItem {
  const title = item.labels?.[role];
  return title ? { ...item, title } : item;
}

/** Pass `role` to get that role's title (e.g. "My team"). */
export function findNavItem(slug: string, role?: Role): NavItem | undefined {
  const item = ALL_NAV_ITEMS.find((i) => i.slug === slug);
  return item && role ? forRole(role, item) : item;
}

export function canAccess(role: Role, item: NavItem): boolean {
  return !item.roles || item.roles.includes(role);
}

/** The item as the role sees it, with the tabs it may open. The tab row is dropped when one tab or none is left. */
function withTabsForRole(role: Role, item: NavItem): NavItem {
  const own = forRole(role, item);
  if (!item.tabs) return own;
  const rest: NavItem = { ...own };
  delete rest.tabs;
  const tabs = item.tabs.filter((t) => canAccess(role, t)).map((t) => forRole(role, t));
  return tabs.length > 1 ? { ...rest, tabs } : rest;
}

/**
 * The role's entries for one top-level item: the item with the children it may open. Children are dropped when one or
 * none is left: a module with one page needs no sub-menu (the module then carries that page's tabs).
 *
 * When the role may not open the item but may open some of its children, those take the module's place: one child as
 * an entry of its own (a Recruiter's "Client leads", Accounts' "Incentives"), two or more as one entry headed by the
 * first of them (a Manager's "Cost sheet" with Profitability and Funding, T-2393).
 */
function entriesForRole(role: Role, item: NavItem): NavItem[] {
  const children = (item.children ?? []).filter((c) => canAccess(role, c)).map((c) => withTabsForRole(role, c));
  if (!canAccess(role, item)) {
    const left = children.filter((c) => c.slug !== item.slug);
    const head = left[0];
    return head && left.length > 1 ? [{ ...head, children: left }] : left;
  }
  const own: NavItem = { ...withTabsForRole(role, item) };
  delete own.children;
  if (children.length > 1) return [{ ...own, children }];
  const only = children[0];
  return [only && only.slug === own.slug && only.tabs ? { ...own, tabs: only.tabs } : own];
}

/** Sidebar sections and footer items the role can open. Empty sections are dropped. */
export function navForRole(role: Role): { sections: NavSection[]; footer: NavItem[] } {
  return {
    sections: NAV.map((s) => ({ ...s, items: s.items.flatMap((i) => entriesForRole(role, i)) })).filter((s) => s.items.length > 0),
    footer: NAV_FOOTER.filter((i) => canAccess(role, i)).map((i) => forRole(role, i)),
  };
}

/** The part of a URL query an item needs; `URLSearchParams` and Next's `ReadonlyURLSearchParams` both fit. */
export interface NavSearch {
  get(name: string): string | null;
}

/** How well `slug` matches the page: -1 when it does not, else longer path and more query keys score higher. */
function matchScore(slug: string, pathname: string, search: NavSearch): number {
  const [path = "", query = ""] = slug.split("?");
  if (pathname !== `/${path}` && !pathname.startsWith(`/${path}/`)) return -1;
  const pairs = query ? query.split("&").map((p) => p.split("=")) : [];
  if (pairs.some(([key = "", value = ""]) => search.get(key) !== value)) return -1;
  return path.length * 100 + pairs.length;
}

/** An entry matches through its own slug or through one of its tab pages (`/invoices/drafts` is inside "Invoices"). */
function entryScore(item: NavItem, pathname: string, search: NavSearch): number {
  return Math.max(matchScore(item.slug, pathname, search), ...(item.tabs ?? []).map((t) => matchScore(t.slug, pathname, search)));
}

/**
 * The entries the page sits under, outermost first: `[module, child]` on a child page, `[item]` on a page without
 * children, `[]` when no entry matches. The most specific entry wins, and a child with a query
 * (`interviews?when=LINEUP`) only when the query is present; a child that repeats its parent's slug wins the tie.
 * A tab page counts as its sub-area (`/invoices/receivables-aging` gives `[Invoices, Collections]`); `navTabs` names
 * the tab.
 */
export function navTrail(items: NavItem[], pathname: string, search: NavSearch): NavItem[] {
  let best: NavItem[] = [];
  let bestScore = -1;
  for (const item of items) {
    const candidates: NavItem[][] = [[item], ...(item.children ?? []).map((c) => [item, c])];
    for (const trail of candidates) {
      const score = entryScore(trail[trail.length - 1]!, pathname, search);
      if (score > bestScore || (score === bestScore && score >= 0 && trail.length > best.length)) {
        best = trail;
        bestScore = score;
      }
    }
  }
  return best;
}

/**
 * The tab row of the page (R-13): the tabs of the entry the page sits under and the tab that is this page. Undefined
 * when that entry has no tabs or the page is not exactly one of them (a detail page below a tab shows no row).
 */
export function navTabs(items: NavItem[], pathname: string, search: NavSearch): { tabs: NavItem[]; current: NavItem } | undefined {
  const trail = navTrail(items, pathname, search);
  const tabs = trail[trail.length - 1]?.tabs;
  const current = tabs?.find((t) => pathname === `/${t.slug}`);
  return tabs && current ? { tabs, current } : undefined;
}

/** The link of an item: its slug below the root, with its query if it has one. */
export function navHref(item: NavItem): string {
  return `/${item.slug}`;
}
