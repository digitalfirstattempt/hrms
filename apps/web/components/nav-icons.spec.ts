import { NAV } from "@fa/shared";
import { Building2, Users, Wallet } from "lucide-react";
import { describe, expect, it } from "vitest";
import { NAV_ICONS } from "./nav-icons";

const ICON_NAMES = [
  "LayoutDashboard", "Building2", "ClipboardList", "Users", "CalendarDays", "UserCheck", "PhoneCall",
  "Magnet", "Handshake", "IdCard", "CalendarClock", "ListChecks", "Trophy",
  "FileText", "Wallet", "Receipt", "Banknote",
  "Megaphone", "MessageSquareText", "MessagesSquare", "BarChart3", "Sparkles", "Settings",
];

describe("NAV_ICONS", () => {
  it("has a component for every icon name the nav config can use", () => {
    expect(Object.keys(NAV_ICONS).sort()).toEqual([...ICON_NAMES].sort());
    for (const name of ICON_NAMES) {
      expect(NAV_ICONS[name as keyof typeof NAV_ICONS]).toBeTruthy();
    }
  });

  it("maps each name to its lucide icon", () => {
    expect(NAV_ICONS.Building2).toBe(Building2);
    expect(NAV_ICONS.Users).toBe(Users);
    expect(NAV_ICONS.Wallet).toBe(Wallet);
  });

  it("covers every icon used by a nav item", () => {
    for (const section of NAV) {
      for (const item of section.items) {
        expect(NAV_ICONS[item.icon], item.slug).toBeTruthy();
      }
    }
  });
});
