// @vitest-environment jsdom
import { STAGES, STAGE_LABEL } from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidateDetailSheet } from "./candidate-detail-sheet";
import type { Candidate } from "./queries";

const queries = vi.hoisted(() => ({
  useCandidate: vi.fn(),
  useCandidateSubmissions: vi.fn(),
  useArchiveCandidate: vi.fn(),
  useDownloadResume: vi.fn(),
}));
const session = vi.hoisted(() => ({ useCurrentUser: vi.fn() }));
const fields = vi.hoisted(() => ({ useCandidateFields: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/candidate-fields", () => fields);
vi.mock("@/lib/save-blob", () => ({ saveBlob }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: keyof typeof STAGE_LABEL) => STAGE_LABEL[stage] }));
vi.mock("sonner", () => ({ toast }));
vi.mock("./candidate-history", () => ({ CandidateHistory: ({ candidateId }: { candidateId: string }) => <p>history of {candidateId}</p> }));
vi.mock("./candidate-interviews", () => ({ CandidateInterviews: ({ candidateId }: { candidateId: string }) => <p>interviews of {candidateId}</p> }));
vi.mock("./candidate-notes", () => ({ CandidateNotes: ({ canAdd }: { canAdd: boolean }) => <p>notes canAdd={String(canAdd)}</p> }));
vi.mock("./candidate-contacts", () => ({ CandidateContacts: ({ canAdd }: { canAdd: boolean }) => <p>contacts canAdd={String(canAdd)}</p> }));
vi.mock("./candidate-privacy", () => ({ CandidatePrivacy: ({ canLog }: { canLog: boolean }) => <p>privacy canLog={String(canLog)}</p> }));
vi.mock("./candidate-merge", () => ({ CandidateMerge: ({ archived, name }: { archived: boolean; name: string }) => <p>merge {name} archived={String(archived)}</p> }));

const candidate = (over: Record<string, unknown> = {}) =>
  ({
    id: "c1",
    code: 12,
    name: "Deepa Candidate",
    phone: "9876543210",
    email: "deepa@example.com",
    currentCompany: "Deepa Textiles",
    experienceMonths: 30,
    currentCtcPaise: 45000000,
    expectedCtcPaise: 55000000,
    noticePeriodDays: 30,
    currentLocation: "Pune",
    education: "B.Com",
    ownsTwoWheeler: true,
    owner: { id: "u2", name: "Deepa Owner" },
    vendor: null,
    vendorSeat: null,
    vendorRemark: null,
    notes: "Call after 5.",
    customFields: {},
    resume: null,
    createdAt: "2026-11-01T10:00:00.000Z",
    archivedAt: null,
    ...over,
  }) as unknown as Candidate;

const archive = { mutate: vi.fn(), isPending: false };
const download = { mutate: vi.fn(), isPending: false };
const onOpenChange = vi.fn();
const onEdit = vi.fn();

const show = (role = "RECRUITER", c: unknown = candidate(), userId = "me") => {
  session.useCurrentUser.mockReturnValue({ id: userId, role });
  queries.useCandidate.mockReturnValue({ data: c, error: null });
  return render(<CandidateDetailSheet candidateId="c1" onOpenChange={onOpenChange} onEdit={onEdit} />);
};
const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  archive.isPending = false;
  download.isPending = false;
  queries.useArchiveCandidate.mockReturnValue(archive);
  queries.useDownloadResume.mockReturnValue(download);
  queries.useCandidateSubmissions.mockReturnValue({ data: { items: [], total: 0 }, error: null });
  fields.useCandidateFields.mockReturnValue({ data: { items: [] } });
});
afterEach(cleanup);

describe("CandidateDetailSheet states", () => {
  it("renders nothing when no candidate is chosen", () => {
    render(<CandidateDetailSheet candidateId={null} onOpenChange={onOpenChange} onEdit={onEdit} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the API's sentence when the candidate cannot load", () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "RECRUITER" });
    queries.useCandidate.mockReturnValue({ data: undefined, error: new ApiError(404, ["Candidate not found."]) });
    render(<CandidateDetailSheet candidateId="c1" onOpenChange={onOpenChange} onEdit={onEdit} />);
    expect(screen.getByText("Candidate not found.")).toBeTruthy();
  });

  it("shows a loading state before the candidate arrives", () => {
    session.useCurrentUser.mockReturnValue({ id: "me", role: "RECRUITER" });
    queries.useCandidate.mockReturnValue({ data: undefined, error: null });
    render(<CandidateDetailSheet candidateId="c1" onOpenChange={onOpenChange} onEdit={onEdit} />);
    expect(screen.getByText("Loading candidate")).toBeTruthy();
  });
});

describe("CandidateDetailSheet details", () => {
  it("prints the code, name, company and location, and the fields in their units", () => {
    show("RECRUITER");
    expect(screen.getByText("CAND-0012")).toBeTruthy();
    expect(screen.getByText("Deepa Textiles · Pune", { selector: "[data-slot=sheet-description]" })).toBeTruthy();
    expect(screen.getByText("9876543210")).toBeTruthy();
    expect(screen.getByText("deepa@example.com")).toBeTruthy();
    expect(screen.getByText("2.5 yrs")).toBeTruthy();
    expect(screen.getByText("₹4,50,000")).toBeTruthy();
    expect(screen.getByText("₹5,50,000")).toBeTruthy();
    expect(screen.getByText("30 days")).toBeTruthy();
    expect(screen.getByText("Yes")).toBeTruthy();
    expect(screen.getByText("Deepa Owner")).toBeTruthy();
    expect(screen.getByText("Call after 5.")).toBeTruthy();
  });

  it("says you for your own candidate, joins at once for a zero notice and No for no two-wheeler", () => {
    show("RECRUITER", candidate({ owner: { id: "me", name: "Deepa Me" }, noticePeriodDays: 0, ownsTwoWheeler: false }), "me");
    expect(screen.getByText("Deepa Me (you)")).toBeTruthy();
    expect(screen.getByText("Can join at once")).toBeTruthy();
    expect(screen.getByText("No")).toBeTruthy();
  });

  it("prints a dash for every field with no value and a generic subtitle", () => {
    show(
      "RECRUITER",
      candidate({
        email: null,
        currentCompany: null,
        currentLocation: null,
        experienceMonths: null,
        currentCtcPaise: null,
        expectedCtcPaise: null,
        noticePeriodDays: null,
        education: null,
        ownsTwoWheeler: null,
        notes: null,
      }),
    );
    expect(screen.getByText("Candidate details.")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(8);
  });

  it("shows the vendor, its remark and the recruiter seat to an Owner, not to a Recruiter", () => {
    const withVendor = candidate({
      vendor: { id: "v1", name: "Deepa Staffing", code: 3 },
      vendorSeat: { id: "s1", name: "Deepa Seat" },
      vendorRemark: "Round 1 Monday",
    });
    const view = show("BOSS", withVendor);
    expect(screen.getByText("Deepa Staffing (VEN-0003)")).toBeTruthy();
    expect(screen.getByText("Deepa Seat")).toBeTruthy();
    expect(screen.getByText("Round 1 Monday")).toBeTruthy();
    view.unmount();
    show("RECRUITER", withVendor);
    expect(screen.queryByText("Recruiter seat")).toBeNull();
  });

  it("prints the live custom fields", () => {
    fields.useCandidateFields.mockReturnValue({ data: { items: [{ id: "f1", label: "Notice reason", type: "TEXT" }, { id: "f2", label: "Has licence", type: "BOOLEAN" }] } });
    show("RECRUITER", candidate({ customFields: { f1: "Relocating", f2: true } }));
    expect(screen.getByText("Notice reason")).toBeTruthy();
    expect(screen.getByText("Relocating")).toBeTruthy();
    expect(screen.getByText("Has licence")).toBeTruthy();
  });

  it("works while the custom field list is loading", () => {
    fields.useCandidateFields.mockReturnValue({ data: undefined });
    show("RECRUITER");
    expect(screen.getByText("Added")).toBeTruthy();
  });
});

describe("CandidateDetailSheet tabs per role", () => {
  it("gives a Recruiter details, history, interviews, notes, contacts and privacy, and no merge", () => {
    show("RECRUITER");
    expect(tabNames()).toEqual(["Details", "History", "Interviews", "Notes", "Contacts", "Privacy"]);
  });

  it("gives an Owner all seven", () => {
    show("BOSS");
    expect(tabNames()).toEqual(["Details", "History", "Interviews", "Notes", "Contacts", "Privacy", "Merge"]);
  });

  it("gives a Manager the merge tab too", () => {
    show("MANAGER");
    expect(tabNames()).toContain("Merge");
  });

  it("gives Accounts only details, history and interviews", () => {
    show("ACCOUNTS");
    expect(tabNames()).toEqual(["Details", "History", "Interviews"]);
  });

  it("opens each tab's content for the candidate", async () => {
    const user = userEvent.setup();
    show("BOSS");
    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByText("history of c1")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Interviews" }));
    expect(screen.getByText("interviews of c1")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getByText("notes canAdd=true")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Privacy" }));
    expect(screen.getByText("privacy canLog=true")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Contacts" }));
    expect(screen.getByText("contacts canAdd=true")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Merge" }));
    expect(screen.getByText("merge Deepa Candidate archived=false")).toBeTruthy();
  });
});

describe("CandidateDetailSheet WhatsApp", () => {
  it("gives a Recruiter a chat link with the typed starting message", async () => {
    const user = userEvent.setup();
    show("RECRUITER");
    const link = screen.getByRole("link", { name: /Open WhatsApp/ });
    expect(link.getAttribute("href")).toBe("https://wa.me/919876543210");
    await user.type(screen.getByLabelText("Starting message"), "Hello Deepa");
    expect(screen.getByRole("link", { name: /Open WhatsApp/ }).getAttribute("href")).toBe("https://wa.me/919876543210?text=Hello%20Deepa");
  });

  it("shows nothing for a phone that is not a mobile number", () => {
    show("RECRUITER", candidate({ phone: "12345" }));
    expect(screen.queryByRole("link", { name: /Open WhatsApp/ })).toBeNull();
  });

  it("is not for an Owner or an archived candidate", () => {
    const view = show("BOSS");
    expect(screen.queryByRole("link", { name: /Open WhatsApp/ })).toBeNull();
    view.unmount();
    show("RECRUITER", candidate({ archivedAt: "2026-11-05T10:00:00.000Z" }));
    expect(screen.queryByRole("link", { name: /Open WhatsApp/ })).toBeNull();
  });
});

describe("CandidateDetailSheet pipeline", () => {
  it("says the candidate was not put forward yet", () => {
    show();
    expect(screen.getByText("Not put forward for any requirement yet.")).toBeTruthy();
  });

  it("shows a placeholder while loading and the API's sentence on failure", () => {
    queries.useCandidateSubmissions.mockReturnValue({ data: undefined, error: null });
    const view = show();
    expect(view.container.ownerDocument.querySelector("[data-slot=skeleton]")).toBeTruthy();
    view.unmount();
    queries.useCandidateSubmissions.mockReturnValue({ data: undefined, error: new ApiError(403, ["No pipeline access."]) });
    show();
    expect(screen.getByText("No pipeline access.")).toBeTruthy();
  });

  it("lists the submissions with their stage and links to the board filtered to them", () => {
    queries.useCandidateSubmissions.mockReturnValue({
      data: { total: 2, items: [{ id: "s1", stage: STAGES[2], requirement: { title: "Sales executive", client: { name: "Deepa Traders" } } }, { id: "s2", stage: STAGES[5], requirement: { title: "Field sales", client: { name: "Deepa Mills" } } }] },
      error: null,
    });
    show();
    expect(screen.getByText("Sales executive")).toBeTruthy();
    expect(screen.getByText(STAGE_LABEL[STAGES[2]])).toBeTruthy();
    expect(screen.getByText(STAGE_LABEL[STAGES[5]])).toBeTruthy();
    expect(screen.getByRole("link", { name: /View on the board/ }).getAttribute("href")).toBe("/candidates/pipeline?candidate=c1");
    expect(screen.queryByText(/Showing the latest/)).toBeNull();
  });

  it("says when only the latest submissions are shown", () => {
    queries.useCandidateSubmissions.mockReturnValue({
      data: { total: 7, items: [{ id: "s1", stage: STAGES[0], requirement: { title: "Sales executive", client: { name: "Deepa Traders" } } }] },
      error: null,
    });
    show();
    expect(screen.getByText("Showing the latest 1 of 7.")).toBeTruthy();
  });
});

describe("CandidateDetailSheet resume", () => {
  const withResume = candidate({ resume: { fileName: "cv.pdf", sizeBytes: 2048, uploadedAt: "2026-11-02T10:00:00.000Z" } });

  it("says there is no resume yet", () => {
    show();
    expect(screen.getByText("No resume yet. Use Edit to add one.")).toBeTruthy();
  });

  it("downloads the resume under its own name", async () => {
    const user = userEvent.setup();
    show("RECRUITER", withResume);
    expect(screen.getByText("cv.pdf")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Download/ }));
    const [id, opts] = download.mutate.mock.calls[0];
    expect(id).toBe("c1");
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(saveBlob).toHaveBeenCalledWith(blob, "cv.pdf");
  });

  it("toasts the API's sentence when the download fails, and disables the button while it runs", async () => {
    const user = userEvent.setup();
    show("RECRUITER", withResume);
    await user.click(screen.getByRole("button", { name: /Download/ }));
    download.mutate.mock.calls[0][1].onError(new ApiError(404, ["Resume not found."]));
    expect(toast.error).toHaveBeenCalledWith("Resume not found.");
    cleanup();
    download.isPending = true;
    show("RECRUITER", withResume);
    expect(screen.getByRole("button", { name: /Download/ })).toHaveProperty("disabled", true);
  });
});

describe("CandidateDetailSheet edit and archive", () => {
  it("passes the candidate to Edit", async () => {
    const user = userEvent.setup();
    const c = candidate();
    show("RECRUITER", c);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalledWith(c);
  });

  it("confirms before archiving, then archives, toasts and closes", async () => {
    const user = userEvent.setup();
    show("MANAGER");
    await user.click(screen.getByRole("button", { name: /^Archive$/ }));
    const dialog = screen.getByRole("dialog", { name: "Archive Deepa Candidate?" });
    expect(archive.mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Archive candidate" }));
    const [id, opts] = archive.mutate.mock.calls[0];
    expect(id).toBe("c1");
    act(() => opts.onSuccess({ name: "Deepa Candidate" }));
    expect(toast.success).toHaveBeenCalledWith("Deepa Candidate archived.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the sheet open and toasts the API's sentence when archiving is refused", async () => {
    const user = userEvent.setup();
    show("MANAGER");
    await user.click(screen.getByRole("button", { name: /^Archive$/ }));
    await user.click(screen.getByRole("button", { name: "Archive candidate" }));
    archive.mutate.mock.calls[0][1].onError(new ApiError(403, ["You cannot archive this candidate."]));
    expect(toast.error).toHaveBeenCalledWith("You cannot archive this candidate.");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("cancelling the confirm archives nothing", async () => {
    const user = userEvent.setup();
    show("MANAGER");
    await user.click(screen.getByRole("button", { name: /^Archive$/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(archive.mutate).not.toHaveBeenCalled();
  });

  it("an archived candidate has no Edit or Archive, says when, and shows read-only tabs", async () => {
    const user = userEvent.setup();
    show("BOSS", candidate({ archivedAt: "2026-11-05T10:00:00.000Z" }));
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Archive$/ })).toBeNull();
    expect(screen.getByText(/^Archived on .* They are hidden from the list/)).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Notes" }));
    expect(screen.getByText("notes canAdd=false")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Contacts" }));
    expect(screen.getByText("contacts canAdd=false")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Merge" }));
    expect(screen.getByText("merge Deepa Candidate archived=true")).toBeTruthy();
  });
});
