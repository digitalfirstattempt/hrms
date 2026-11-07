import type { NavIcon } from "@fa/shared";
import {
  Activity, Banknote, BarChart3, Building2, CalendarClock, CalendarDays, ClipboardList, CreditCard, FileText, Handshake, IdCard,
  Landmark, LayoutDashboard, ListChecks, LifeBuoy, Magnet, Megaphone, MessageSquareText, MessagesSquare, PhoneCall, Receipt, Settings,
  ScrollText, ShieldCheck, Sparkles, Timer, Trophy, UserCheck, Users, Wallet,
  type LucideIcon,
} from "lucide-react";

export const NAV_ICONS: Record<NavIcon, LucideIcon> = {
  LayoutDashboard, Building2, ClipboardList, Users, CalendarDays, UserCheck, PhoneCall,
  Magnet, Handshake, IdCard, CalendarClock, ListChecks, Trophy,
  FileText, Wallet, Receipt, Banknote,
  Megaphone, MessageSquareText, MessagesSquare, BarChart3, Sparkles, Settings, ScrollText, Activity, ShieldCheck, Timer, Landmark, CreditCard, LifeBuoy,
};
