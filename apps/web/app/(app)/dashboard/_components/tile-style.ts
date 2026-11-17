import type { StatTone } from "@/components/patterns/stat-card";
import {
  AlertTriangle,
  BarChart3,
  CalendarCheck,
  CalendarClock,
  ClipboardList,
  FileCheck,
  FileText,
  Hash,
  IndianRupee,
  ListChecks,
  PhoneCall,
  Receipt,
  ReceiptText,
  UserCheck,
  UserPlus,
  Wallet,
  type LucideIcon,
} from "lucide-react";

type TileStyle = { icon: LucideIcon; tone: StatTone; /** Tint the tile while its value is above 0: the number waits for action. */ alertWhenAboveZero?: boolean };

/**
 * How each `GET /dashboard` tile looks (Figma StatCard): presentation only, the API still decides which tiles a
 * role gets. A key not listed here gets a plain tile, so a new tile needs no web change.
 */
const TILE_STYLE: Record<string, TileStyle> = {
  openRequirements: { icon: ClipboardList, tone: "primary" },
  submissionsThisWeek: { icon: FileCheck, tone: "success" },
  interviewsToday: { icon: CalendarCheck, tone: "info" },
  joiningsThisMonth: { icon: UserPlus, tone: "primary" },
  teamAttendanceToday: { icon: UserCheck, tone: "success" },
  checkedInToday: { icon: UserCheck, tone: "success" },
  pendingLeave: { icon: CalendarClock, tone: "warning", alertWhenAboveZero: true },
  pendingExpenses: { icon: Receipt, tone: "warning", alertWhenAboveZero: true },
  pendingExpensesAmount: { icon: Receipt, tone: "warning" },
  approvedExpensesThisMonth: { icon: ReceiptText, tone: "success" },
  approvedExpensesAmountThisMonth: { icon: ReceiptText, tone: "success" },
  tasksDue: { icon: ListChecks, tone: "warning", alertWhenAboveZero: true },
  followUpsDue: { icon: PhoneCall, tone: "warning", alertWhenAboveZero: true },
  invoicesOutstanding: { icon: FileText, tone: "warning" },
  invoicesOverdue: { icon: AlertTriangle, tone: "danger", alertWhenAboveZero: true },
  revenueRaisedThisMonth: { icon: BarChart3, tone: "primary" },
  revenueCollectedThisMonth: { icon: IndianRupee, tone: "success" },
  payslipsThisMonth: { icon: Wallet, tone: "primary" },
  payslipsGrossThisMonth: { icon: Wallet, tone: "primary" },
};

const PLAIN: TileStyle = { icon: Hash, tone: "primary" };

/** Icon, tone and highlight for a tile. */
export function tileStyle(tile: { key: string; value: number }): { icon: LucideIcon; tone: StatTone; highlight: boolean } {
  const style = TILE_STYLE[tile.key] ?? PLAIN;
  return { icon: style.icon, tone: style.tone, highlight: style.alertWhenAboveZero === true && tile.value > 0 };
}
