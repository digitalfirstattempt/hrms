import type { NavIcon } from "@fa/shared";
import {
  Banknote, BarChart3, Building2, CalendarClock, ClipboardList, FileText, Handshake, IdCard, LayoutDashboard,
  ListChecks, Magnet, Megaphone, MessageSquareText, Receipt, Settings, Sparkles, SquareKanban, Trophy, Users, Wallet,
  type LucideIcon,
} from "lucide-react";

export const NAV_ICONS: Record<NavIcon, LucideIcon> = {
  LayoutDashboard, Building2, ClipboardList, Users, KanbanSquare: SquareKanban, Magnet, Handshake,
  IdCard, CalendarClock, ListChecks, Trophy,
  FileText, Wallet, Receipt, Banknote,
  Megaphone, MessageSquareText, BarChart3, Sparkles, Settings,
};
