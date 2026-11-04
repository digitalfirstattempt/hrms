import { describe, expect, it } from "vitest";
import { DEPLOYMENT_STATUSES, DEPLOYMENT_STATUS_LABEL, canReadDeployments, canWriteDeployments } from "./deployments.js";
import { ROLES } from "./roles.js";

describe("deployment access (D-271)", () => {
  it("lets the Owner, Managers and Accounts read; TL and Recruiter not", () => {
    expect(ROLES.filter(canReadDeployments)).toEqual(["BOSS", "MANAGER", "ACCOUNTS"]);
  });

  it("lets only the Owner and Managers write", () => {
    expect(ROLES.filter(canWriteDeployments)).toEqual(["BOSS", "MANAGER"]);
  });

  it("labels every status", () => {
    for (const status of DEPLOYMENT_STATUSES) expect(DEPLOYMENT_STATUS_LABEL[status]).not.toBe("");
  });
});
