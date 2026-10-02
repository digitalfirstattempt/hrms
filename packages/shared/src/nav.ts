/** Icon names are lucide-react component names; apps/web maps them to components. */
export type NavIcon =
  | "LayoutDashboard" | "Building2" | "ClipboardList" | "Users" | "KanbanSquare" | "Magnet" | "Handshake"
  | "IdCard" | "CalendarClock" | "ListChecks" | "Trophy"
  | "FileText" | "Wallet" | "Receipt" | "Banknote"
  | "Megaphone" | "MessageSquareText" | "BarChart3" | "Sparkles" | "Settings";

export interface NavItem {
  slug: string;
  title: string;
  icon: NavIcon;
  /** One-line purpose, shown on the page header and empty state. */
  purpose: string;
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAV: NavSection[] = [
  {
    title: "Overview",
    items: [
      { slug: "dashboard", title: "Dashboard", icon: "LayoutDashboard", purpose: "Today's numbers for your role: openings, submissions, interviews, joinings and revenue." },
    ],
  },
  {
    title: "Recruitment",
    items: [
      { slug: "clients", title: "Clients", icon: "Building2", purpose: "Companies you hire for, their contacts, agreements and commercial terms." },
      { slug: "requirements", title: "Requirements", icon: "ClipboardList", purpose: "Open job requirements from clients, assigned to team leads and recruiters." },
      { slug: "candidates", title: "Candidates", icon: "Users", purpose: "Searchable candidate database with resumes, notes and history." },
      { slug: "pipeline", title: "Pipeline", icon: "KanbanSquare", purpose: "Track every candidate from submission to interview, offer and joining." },
      { slug: "leads", title: "Leads & Sourcing", icon: "Magnet", purpose: "Raw leads from job portals and referrals, waiting to be screened." },
      { slug: "vendors", title: "Vendors", icon: "Handshake", purpose: "Partner agencies that share candidates, with their submissions and payouts." },
    ],
  },
  {
    title: "People",
    items: [
      { slug: "employees", title: "Employees", icon: "IdCard", purpose: "Your internal team: profiles, roles, reporting lines and documents." },
      { slug: "attendance", title: "Attendance & Shifts", icon: "CalendarClock", purpose: "Check-ins, shifts, leaves and attendance reports." },
      { slug: "tasks", title: "Tasks & Meetings", icon: "ListChecks", purpose: "Assign daily tasks, schedule meetings and follow-ups." },
      { slug: "performance", title: "Performance & Rewards", icon: "Trophy", purpose: "Targets, leaderboards, incentives and rewards for the team." },
    ],
  },
  {
    title: "Finance",
    items: [
      { slug: "invoices", title: "Invoices", icon: "FileText", purpose: "Raise invoices to clients for successful joinings." },
      { slug: "payments", title: "Payments", icon: "Wallet", purpose: "Record client payments received and track outstanding amounts." },
      { slug: "expenses", title: "Expenses", icon: "Receipt", purpose: "Log and approve business expenses." },
      { slug: "payroll", title: "Payroll", icon: "Banknote", purpose: "Monthly salaries, incentives and payslips for employees." },
    ],
  },
  {
    title: "Engage",
    items: [
      { slug: "announcements", title: "Announcements", icon: "Megaphone", purpose: "Share news and updates with the whole team or one group." },
      { slug: "feedback", title: "Daily Feedback", icon: "MessageSquareText", purpose: "End-of-day updates from recruiters, reviewed by team leads." },
    ],
  },
  {
    title: "Insights",
    items: [
      { slug: "reports", title: "Reports", icon: "BarChart3", purpose: "Recruitment, team and finance reports you can filter and export." },
      { slug: "ai", title: "AI Assistant", icon: "Sparkles", purpose: "Ask questions about your data, match candidates and draft messages." },
    ],
  },
];

export const NAV_FOOTER: NavItem[] = [
  { slug: "settings", title: "Settings", icon: "Settings", purpose: "Company profile, users, roles, shifts and preferences." },
];

export const ALL_NAV_ITEMS: NavItem[] = [...NAV.flatMap((s) => s.items), ...NAV_FOOTER];

export function findNavItem(slug: string): NavItem | undefined {
  return ALL_NAV_ITEMS.find((i) => i.slug === slug);
}
