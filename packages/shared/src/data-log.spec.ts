import { describe, expect, it } from "vitest";
import { ROLES } from "./roles.js";
import { canWriteDataLog, DATA_LOG_READ_ROLES, DATA_LOG_STATUS_LABEL, DATA_LOG_STATUSES } from "./data-log.js";
import { canAccess, findNavItem } from "./nav.js";

describe("data log", () => {
  it("labels every status", () => {
    expect(Object.keys(DATA_LOG_STATUS_LABEL).sort()).toEqual([...DATA_LOG_STATUSES].sort());
  });

  it("is written by the Team Lead only", () => {
    expect(ROLES.filter(canWriteDataLog)).toEqual(["TL"]);
  });

  it("is read by the roles that open Leads", () => {
    const opens = ROLES.filter((role) => {
      const item = findNavItem("leads", role);
      return item !== undefined && canAccess(role, item);
    });
    expect([...DATA_LOG_READ_ROLES].sort()).toEqual([...opens].sort());
  });
});
