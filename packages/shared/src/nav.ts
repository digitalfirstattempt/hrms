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
import { JOINING_READ_ROLES } from "./joinings.js";
import { MY_PERFORMANCE_ROLES } from "./performance.js";
import { SUPPORT_REQUEST_ROLES } from "./support-requests.js";
import { LEADERSHIP_TL_ACCOUNTS as LEADERSHIP_TL_ACCOUNTS_ROLES, MANAGEMENT_ROLES, RECRUITING_ROLES, type Role } from "./roles.js";

/** Icon names are lucide-react component names; apps/web maps them to components. */
export type NavIcon =
  | "LayoutDashboard" | "Building2" | "ClipboardList" | "Users" | "CalendarDays" | "UserCheck" | "PhoneCall"
  | "Magnet" | "Handshake" | "IdCard" | "CalendarClock" | "ListChecks" | "Trophy"
  | "FileText" | "Wallet" | "Receipt" | "Banknote"
  | "Megaphone" | "MessageSquareText" | "MessagesSquare" | "BarChart3" | "Sparkles" | "Settings"
  | "ScrollText" | "Activity" | "ShieldCheck" | "Timer" | "Landmark" | "CreditCard" | "LifeBuoy";

export interface NavItem {
  slug: string;
  title: string;
  icon: NavIcon;
  /** One-line purpose, shown on the page header and empty state. */
  purpose: string;
  /** Roles that can open this module. Omitted = every role. Row-level limits (own/team) are enforced by the API. */
  roles?: Role[];
  /** Per-role title, e.g. "My team" for a TL. Falls back to `title`. */
  labels?: Partial<Record<Role, string>>;
}

export interface NavSection {
  title: string;
  items: NavItem[];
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

export const NAV: NavSection[] = [
  {
    title: "Overview",
    items: [
      { slug: "dashboard", title: "Dashboard", icon: "LayoutDashboard", purpose: "Today's numbers for your role: openings, submissions, interviews and joinings." },
    ],
  },
  {
    title: "Recruitment",
    items: [
      { slug: "clients", title: "Clients", icon: "Building2", purpose: "Companies you hire for, their contacts, agreements and commercial terms.", roles: LEADERSHIP_TL_ACCOUNTS },
      { slug: "requirements", title: "Requirements", icon: "ClipboardList", purpose: "Open job requirements from clients, assigned to team leads and recruiters.", roles: RECRUITING, labels: { RECRUITER: "My requirements" } },
      { slug: "candidates", title: "Candidates", icon: "Users", purpose: "Candidate database, profiles and the pipeline board from interested to joined.", roles: RECRUITING },
      { slug: "interviews", title: "Interviews", icon: "CalendarDays", purpose: "Interview calendar, scheduling and reminders.", roles: RECRUITING },
      { slug: "sla", title: "SLA tracker", icon: "Timer", purpose: "Interview feedback, shortlist and joining turnaround against the SLA, with breaches.", roles: [...SLA_READ_ROLES] },
      { slug: "joinings", title: "Joinings", icon: "UserCheck", purpose: "Selected candidates, offer letters and joining dates.", roles: [...JOINING_READ_ROLES] },
      { slug: "follow-ups", title: "Follow-ups", icon: "PhoneCall", purpose: "Calls and WhatsApp follow-ups due today, tomorrow and overdue.", roles: ["RECRUITER"] },
      { slug: "leads", title: "Leads & sourcing", icon: "Magnet", purpose: "Raw leads from job portals and referrals, waiting to be screened.", roles: LEADERSHIP_TL, labels: { TL: "Leads & data log" } },
      { slug: "vendors", title: "Vendors", icon: "Handshake", purpose: "Partner agencies that share candidates, with their submissions and payouts.", roles: LEADERSHIP_ACCOUNTS },
      { slug: "mapped-vendors", title: "Mapped vendors", icon: "Handshake", purpose: "Partner agencies mapped to you, with their submissions, interviews, selections and joinings.", roles: ["RECRUITER"] },
      // Everyone else with Clients reaches Prospects through its view switch (T-2116, D-2312).
      { slug: "clients/prospects", title: "Client prospects", icon: "Building2", purpose: "Client inquiries routed to you and the prospects they started.", roles: ["RECRUITER"] },
    ],
  },
  {
    title: "People",
    items: [
      { slug: "employees", title: "Employees", icon: "IdCard", purpose: "Your internal team: profiles, roles and reporting lines.", labels: { TL: "My team" } },
      { slug: "attendance", title: "Attendance", icon: "CalendarClock", purpose: "Check-ins, shifts, leaves and attendance reports." },
      { slug: "timesheets", title: "Timesheets", icon: "ClipboardList", purpose: "Monthly attendance of employees deployed at clients: record it, verify it, then record the client's approval with evidence.", roles: [...TIMESHEET_READ_ROLES] },
      { slug: "tasks", title: "Tasks & meetings", icon: "ListChecks", purpose: "Assign daily tasks, schedule meetings and follow-ups.", roles: RECRUITING, labels: { RECRUITER: "Tasks" } },
      { slug: "performance", title: "Performance", icon: "Trophy", purpose: "Monthly targets, the leaderboard and rewards for the team.", roles: RECRUITING, labels: { RECRUITER: "Targets & rewards" } },
      { slug: "my-performance", title: "My performance", icon: "Activity", purpose: "Your own month: your funnel by stage, your day-by-day activity and where you are strong or weak against your team.", roles: [...MY_PERFORMANCE_ROLES] },
      { slug: "incentives", title: "Incentives", icon: "Wallet", purpose: "Incentive rules, what each person has earned, approval and payout.", roles: ["BOSS", "MANAGER", "TL", "RECRUITER", "ACCOUNTS"], labels: { RECRUITER: "My incentives", TL: "Team incentives" } },
      { slug: "my-payslips", title: "My payslips", icon: "Banknote", purpose: "Your own payslips for each month, to download as PDF.", roles: ["MANAGER", "TL", "RECRUITER"] },
    ],
  },
  {
    title: "Finance",
    items: [
      { slug: "invoices", title: "Invoices", icon: "FileText", purpose: "Raise invoices to clients for successful joinings.", roles: LEADERSHIP_ACCOUNTS },
      { slug: "payments", title: "Payments", icon: "Wallet", purpose: "Record client payments, track what is outstanding and pay vendors.", roles: LEADERSHIP_ACCOUNTS },
      { slug: "expenses", title: "Expenses", icon: "Receipt", purpose: "Log and approve business expenses.", roles: LEADERSHIP_ACCOUNTS },
      { slug: "payroll", title: "Payroll", icon: "Banknote", purpose: "Run monthly payroll from each employee's salary and download payslips.", roles: [...SALARY_ROLES] },
      { slug: "cost-sheet", title: "Payroll cost sheet", icon: "Banknote", purpose: "What payroll cost each month for the people deployed at each client site: pay, benefits, adjustments and employer contributions.", roles: [...COST_SHEET_READ_ROLES] },
      { slug: "subscription", title: "Subscription", icon: "CreditCard", purpose: "Your agency's plan: trial, upgrade or downgrade, renewal and cancellation.", roles: [...SUBSCRIPTION_ROLES] },
      { slug: "plan-billing", title: "Plan billing", icon: "Receipt", purpose: "What the platform has billed your agency for its plan: invoices with GST, payments and the history.", roles: [...AGENCY_BILLING_ROLES] },
    ],
  },
  {
    title: "Engage",
    items: [
      { slug: "announcements", title: "Announcements", icon: "Megaphone", purpose: "Share news and updates with the people who report to you." },
      { slug: "policies", title: "Policies", icon: "ScrollText", purpose: "Read the company policies and confirm you have read each version." },
      { slug: "feedback", title: "Daily feedback", icon: "MessageSquareText", purpose: "End-of-day updates from recruiters, reviewed by their team lead, manager or the owner.", roles: RECRUITING },
      { slug: "support", title: "Support", icon: "LifeBuoy", purpose: "Ask the platform for help with your account, plan or something that is broken, and follow each request to its answer.", roles: [...SUPPORT_REQUEST_ROLES] },
      { slug: "chat", title: "Chat", icon: "MessagesSquare", purpose: "Company chat for quick questions and updates." },
    ],
  },
  {
    title: "Insights",
    items: [
      { slug: "reports", title: "Reports", icon: "BarChart3", purpose: "Recruitment performance and finance reports you can filter and export.", roles: LEADERSHIP_TL_ACCOUNTS },
      { slug: "audit", title: "Audit Center", icon: "ShieldCheck", purpose: "A read-only record of who changed, approved or opened what, across the app.", roles: [...AUDIT_ROLES] },
      { slug: "usage-analytics", title: "Usage analytics", icon: "Activity", purpose: "How much of your plan you use: seats, storage, AI and API calls by month, and which modules your team used in the last 30 days.", roles: [...USAGE_ANALYTICS_ROLES] },
      { slug: "ai", title: "AI assistant", icon: "Sparkles", purpose: "Ask questions about your data, match candidates and draft messages.", roles: [...ASSISTANT_ROLES] },
    ],
  },
  {
    title: "Platform",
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

export const NAV_FOOTER: NavItem[] = [
  { slug: "settings", title: "Settings", icon: "Settings", purpose: "Everyone sees their profile and changes their password here. The Owner also sets company details, leave, shifts, payroll and the agency's rules." },
];

export const ALL_NAV_ITEMS: NavItem[] = [...NAV.flatMap((s) => s.items), ...NAV_FOOTER];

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

/** Sidebar sections and footer items the role can open. Empty sections are dropped. */
export function navForRole(role: Role): { sections: NavSection[]; footer: NavItem[] } {
  return {
    sections: NAV.map((s) => ({ ...s, items: s.items.filter((i) => canAccess(role, i)).map((i) => forRole(role, i)) }))
      .filter((s) => s.items.length > 0),
    footer: NAV_FOOTER.filter((i) => canAccess(role, i)).map((i) => forRole(role, i)),
  };
}
