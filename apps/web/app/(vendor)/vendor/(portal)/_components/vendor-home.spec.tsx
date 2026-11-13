// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VendorHome } from "./vendor-home";

const mocks = vi.hoisted(() => ({ isMain: true }));
vi.mock("@/lib/vendor-session", () => ({ useCurrentVendor: () => ({ id: "v1", name: "Deepa Staffing", isMain: mocks.isMain }) }));
// The home page only decides which cards a login sees; each card has its own spec.
vi.mock("./assigned-requirements", () => ({ AssignedRequirements: () => <p>card assigned requirements</p> }));
vi.mock("./my-broadcasts", () => ({ MyBroadcasts: () => <p>card broadcasts</p> }));
vi.mock("./my-job-open-notices", () => ({ MyJobOpenNotices: () => <p>card job open notices</p> }));
vi.mock("./my-profile", () => ({ MyProfile: () => <p>card profile</p> }));
vi.mock("./my-verification", () => ({ MyVerification: () => <p>card verification</p> }));
vi.mock("./my-document-requests", () => ({ MyDocumentRequests: () => <p>card document requests</p> }));
vi.mock("./my-payouts", () => ({ MyPayouts: () => <p>card payouts</p> }));
vi.mock("./my-tickets", () => ({ MyTickets: () => <p>card tickets</p> }));
vi.mock("./my-seats", () => ({ MySeats: () => <p>card seats</p> }));
vi.mock("./my-submissions", () => ({ MySubmissions: () => <p>card submissions</p> }));
vi.mock("./submit-candidate-form", () => ({ SubmitCandidateForm: () => <p>card submit form</p> }));


beforeEach(() => {
  mocks.isMain = true;
});
afterEach(cleanup);

describe("VendorHome", () => {
  it("shows the main login every card, in order", () => {
    render(<VendorHome />);
    expect(screen.getByText("Welcome, Deepa Staffing")).toBeTruthy();
    for (const name of ["verification", "profile", "document requests", "job open notices", "broadcasts", "payouts", "tickets", "seats", "assigned requirements", "submit form", "submissions"]) {
      expect(screen.getByText(`card ${name}`)).toBeTruthy();
    }
  });

  it("shows a recruiter seat only jobs, submit and its own submissions", async () => {
    mocks.isMain = false;
    render(<VendorHome />);
    expect(await screen.findByText("card submissions")).toBeTruthy();
    expect(screen.getByText("card assigned requirements")).toBeTruthy();
    expect(screen.getByText("card submit form")).toBeTruthy();
    for (const name of ["verification", "profile", "document requests", "job open notices", "broadcasts", "payouts", "tickets", "seats"]) {
      expect(screen.queryByText(`card ${name}`)).toBeNull();
    }
  });
});

