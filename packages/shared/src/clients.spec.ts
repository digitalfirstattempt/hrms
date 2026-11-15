import { describe, expect, it } from "vitest";
import { CLIENT_FEE_HISTORY_ROLES } from "./clients.js";
import { PERMISSION_MODULES } from "./permissions.js";

describe("CLIENT_FEE_HISTORY_ROLES", () => {
  it("is management and finance, never a TL or Recruiter (Excel FLOW-016)", () => {
    expect([...CLIENT_FEE_HISTORY_ROLES].sort()).toEqual(["ACCOUNTS", "BOSS", "MANAGER"]);
  });

  it("is narrower than who may view a client by default", () => {
    const viewers: readonly string[] = PERMISSION_MODULES.clients.defaults.view;
    for (const role of CLIENT_FEE_HISTORY_ROLES) expect(viewers).toContain(role);
    expect(viewers).toContain("TL");
  });
});
