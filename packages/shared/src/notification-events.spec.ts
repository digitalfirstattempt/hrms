import { describe, expect, it } from "vitest";
import {
  HIDDEN_AMOUNT,
  NOTIFICATION_FINANCE_KINDS,
  canManageNotificationEvents,
  hideMoneyAmounts,
  mayReceiveNotificationCopy,
  seesNotificationMoney,
} from "./notification-events.js";
import { ROLES } from "./roles.js";
import { NOTIFICATION_KINDS } from "./tasks.js";

describe("hideMoneyAmounts", () => {
  it("replaces every rupee amount the API writes", () => {
    expect(hideMoneyAmounts("Deepa logged an expense: Taxi, ₹92,040.")).toBe(`Deepa logged an expense: Taxi, ${HIDDEN_AMOUNT}.`);
    expect(hideMoneyAmounts("₹35,000.50 and -₹5,000 due")).toBe(`${HIDDEN_AMOUNT} and ${HIDDEN_AMOUNT} due`);
    expect(hideMoneyAmounts("Invoice of INR 1,20,000.00 is overdue")).toBe(`Invoice of ${HIDDEN_AMOUNT} is overdue`);
    expect(hideMoneyAmounts("Paid Rs. 500 today")).toBe(`Paid ${HIDDEN_AMOUNT} today`);
  });

  it("leaves text without money alone", () => {
    const text = "Invoice INV-0012 for Deepa Textiles is 3 days overdue (CAND-0001, Rs list).";
    expect(hideMoneyAmounts(text)).toBe(text);
  });
});

describe("notification event roles", () => {
  it("only the Owner sets the rules; Owner and Accounts read amounts", () => {
    expect(ROLES.filter(canManageNotificationEvents)).toEqual(["BOSS"]);
    expect(ROLES.filter(seesNotificationMoney).sort()).toEqual(["ACCOUNTS", "BOSS"]);
  });

  it("copies a finance or pay notice only to Owner and Accounts, any other notice to anyone", () => {
    expect(NOTIFICATION_FINANCE_KINDS.every((k) => NOTIFICATION_KINDS.includes(k))).toBe(true);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("INVOICE_OVERDUE", r)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("PAYSLIP_READY", r)).sort()).toEqual(["ACCOUNTS", "BOSS"]);
    expect(ROLES.filter((r) => mayReceiveNotificationCopy("TASK_ASSIGNED", r))).toEqual([...ROLES]);
  });
});
