// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AssignedRequirements } from "./assigned-requirements";
import { JobResponse } from "./job-response";
import { MySubmissions } from "./my-submissions";
import { RaiseTicketSheet } from "./raise-ticket-sheet";
import { SubmitCandidateForm } from "./submit-candidate-form";

const mocks = vi.hoisted(() => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() },
  q: new URLSearchParams(),
  setParams: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  saveBlob: vi.fn(),
  isMain: true,
}));
vi.mock("@/lib/api/client", () => ({ api: mocks.api }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/save-blob", () => ({ saveBlob: mocks.saveBlob }));
vi.mock("@/lib/vendor-session", async () => {
  const actual = await vi.importActual<typeof import("@/lib/vendor-session")>("@/lib/vendor-session");
  return { ...actual, useCurrentVendor: () => ({ id: "v1", name: "Deepa Staffing", isMain: mocks.isMain }) };
});
vi.mock("@/lib/list-params", async () => {
  const actual = await vi.importActual<typeof import("@/lib/list-params")>("@/lib/list-params");
  return { ...actual, useListParams: () => ({ searchParams: mocks.q, page: Number(mocks.q.get("page") ?? 1), get: (k: string) => mocks.q.get(k) ?? "", setParams: mocks.setParams }) };
});

const ok = (data: unknown) => ({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => ({ data: undefined, error: { message }, response: { ok: false, status } });
const page = (items: unknown[], extra: Record<string, unknown> = {}) => ({ items, total: items.length, page: 1, pageSize: 20, ...extra });

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
function get(routes: Record<string, unknown>) {
  mocks.api.GET.mockImplementation((path: string) => Promise.resolve((routes[path] ?? ok(page([]))) as never));
}
async function choose(user: ReturnType<typeof userEvent.setup>, trigger: HTMLElement, option: string | RegExp) {
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: option }));
}

const requirement = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  title: "Java developer",
  location: "Pune",
  description: "Build services.",
  prescreenQuestions: [],
  myResponse: null,
  ...over,
});
const submission = (over: Record<string, unknown> = {}) => ({
  id: "s1",
  name: "Deepa Candidate",
  phone: "9876543210",
  currentLocation: "Pune",
  experienceMonths: 27,
  currentCtcPaise: 24000000,
  noticePeriodDays: 30,
  submittedAt: "2026-11-10T10:00:00.000Z",
  stage: "SUBMITTED",
  stageLabel: "Submitted",
  rejection: null,
  remark: null,
  resume: { fileName: "resume.pdf" },
  ...over,
});

beforeEach(() => {
  installDomPolyfills();
  vi.resetAllMocks();
  mocks.q = new URLSearchParams();
  mocks.isMain = true;
});
afterEach(cleanup);

describe("MySubmissions", () => {
  it("shows each candidate with profile, status and the staff remark, and no job or client", async () => {
    get({
      "/vendor-portal/submissions": ok(
        page([
          submission({ remark: "Call back Monday" }),
          submission({ id: "s2", name: "Deepa Two", phone: "9000000002", currentLocation: null, experienceMonths: null, currentCtcPaise: null, noticePeriodDays: null, rejection: { vendorFeedback: "Salary too high" }, remark: null }),
          submission({ id: "s3", name: "Deepa Three", phone: "9000000003", rejection: { vendorFeedback: "Not a fit" }, remark: "See note" }),
        ]),
      ),
    });
    wrap(<MySubmissions />);
    const row = (await screen.findByText("Deepa Candidate")).closest("tr") as HTMLElement;
    expect(within(row).getByText("Pune · 2 yrs 3 mos")).toBeTruthy();
    expect(within(row).getByText("Call back Monday")).toBeTruthy();
    expect(within(row).getByText("resume.pdf")).toBeTruthy();
    expect(screen.getByText("Salary too high")).toBeTruthy();
    expect(screen.getByText("Not a fit")).toBeTruthy();
    expect(screen.getByText("See note")).toBeTruthy();
  });

  it("shows the empty state, a search empty state and the API's error", async () => {
    get({});
    wrap(<MySubmissions />);
    expect(await screen.findByText("No submissions yet")).toBeTruthy();
    cleanup();
    mocks.q = new URLSearchParams("q=zzz");
    wrap(<MySubmissions />);
    expect(await screen.findByText("No submissions match this search")).toBeTruthy();
    expect(mocks.api.GET).toHaveBeenCalledWith("/vendor-portal/submissions", { params: { query: { q: "zzz", page: 1, pageSize: 20 } } });
    cleanup();
    get({ "/vendor-portal/submissions": fail(500, "Submissions are down.") });
    wrap(<MySubmissions />);
    expect(await screen.findByText("Submissions are down.")).toBeTruthy();
  });

  it("puts search and page into the URL", async () => {
    get({ "/vendor-portal/submissions": ok({ items: [submission()], total: 45, page: 1, pageSize: 20 }) });
    wrap(<MySubmissions />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Search submissions"), "deepa{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ q: "deepa", page: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ page: "2" });
  });

  it("adds a missing resume with a valid file and toasts", async () => {
    get({ "/vendor-portal/submissions": ok(page([submission({ resume: null, stage: "SUBMITTED" })])) });
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<MySubmissions />);
    const user = userEvent.setup();
    const input = (await screen.findByLabelText("Resume for Deepa Candidate")) as HTMLInputElement;
    await user.upload(input, new File(["%PDF"], "cv.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(mocks.api.PUT).toHaveBeenCalledWith("/vendor-portal/submissions/{id}/resume", expect.objectContaining({ params: { path: { id: "s1" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Resume added for Deepa Candidate."));
  });

  it("refuses a wrong file type, an empty file and one over 2 MB without calling the API", async () => {
    get({ "/vendor-portal/submissions": ok(page([submission({ resume: null })])) });
    wrap(<MySubmissions />);
    const user = userEvent.setup({ applyAccept: false });
    const input = (await screen.findByLabelText("Resume for Deepa Candidate")) as HTMLInputElement;
    await user.upload(input, new File(["x"], "cv.txt", { type: "text/plain" }));
    expect(mocks.toast.error).toHaveBeenLastCalledWith("The resume must be a PDF, DOC or DOCX file.");
    await user.upload(input, new File([], "cv.pdf", { type: "application/pdf" }));
    expect(mocks.toast.error).toHaveBeenLastCalledWith("The resume file is empty.");
    await user.upload(input, new File([new Uint8Array(3 * 1024 * 1024)], "cv.pdf", { type: "application/pdf" }));
    expect(mocks.toast.error).toHaveBeenLastCalledWith("The resume must be 2 MB or smaller.");
    expect(mocks.api.PUT).not.toHaveBeenCalled();
  });

  it("toasts the API's refusal when the resume upload fails", async () => {
    get({ "/vendor-portal/submissions": ok(page([submission({ resume: null })])) });
    mocks.api.PUT.mockResolvedValue(fail(413, "The file is too large."));
    wrap(<MySubmissions />);
    await userEvent.setup().upload((await screen.findByLabelText("Resume for Deepa Candidate")) as HTMLInputElement, new File(["%PDF"], "cv.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("The file is too large."));
  });

  describe("put forward", () => {
    const withQuestions = requirement({
      prescreenQuestions: [
        { id: "q1", text: "Ready to relocate?", type: "YES_NO", mandatory: true },
        { id: "q2", text: "Years of Java", type: "NUMBER", mandatory: false },
      ],
    });
    function setup(limits: unknown = { maxActiveJobs: 3, activeJobs: 3, maxOpenPerJob: 5, jobs: [{ requirementId: "r1", openSubmissions: 5 }] }) {
      get({
        "/vendor-portal/submissions": ok(page([submission({ stage: null, stageLabel: null })])),
        "/vendor-portal/requirements": ok(page([withQuestions])),
        "/vendor-portal/submissions/limits": ok(limits),
      });
    }

    it("asks for a requirement first", async () => {
      setup();
      wrap(<MySubmissions />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Put forward" }));
      await user.click(await screen.findByRole("button", { name: "Put forward" }));
      expect(await screen.findByText("Choose the requirement.")).toBeTruthy();
      expect(mocks.api.POST).not.toHaveBeenCalled();
    });

    it("holds back a mandatory question left blank, then sends the exact answers and toasts", async () => {
      setup();
      mocks.api.POST.mockResolvedValue(ok({}));
      wrap(<MySubmissions />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Put forward" }));
      const dialog = await screen.findByRole("dialog");
      await choose(user, within(dialog).getByRole("combobox"), /Java developer/);
      expect(await within(dialog).findByText(/Jobs you have candidates on:/)).toBeTruthy();
      expect(within(dialog).getByText("5 of 5")).toBeTruthy();
      await user.click(within(dialog).getByRole("button", { name: "Put forward" }));
      expect(await within(dialog).findByText("Answer “Ready to relocate?”.")).toBeTruthy();
      expect(mocks.api.POST).not.toHaveBeenCalled();
      await choose(user, within(dialog).getByRole("combobox", { name: /Ready to relocate/ }), "Yes");
      await user.type(within(dialog).getByLabelText("Years of Java"), "4");
      await user.click(within(dialog).getByRole("button", { name: "Put forward" }));
      await waitFor(() =>
        expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/submissions/{id}/submit", {
          params: { path: { id: "s1" } },
          body: { requirementId: "r1", answers: [{ questionId: "q1", answer: "YES" }, { questionId: "q2", answer: "4" }] },
        }),
      );
      await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Candidate submitted."));
    });

    it("keeps the dialog open with the API's gate sentence", async () => {
      setup({ maxActiveJobs: null, activeJobs: 0, maxOpenPerJob: null, jobs: [] });
      mocks.api.POST.mockResolvedValue(fail(409, "The resume is missing."));
      wrap(<MySubmissions />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Put forward" }));
      const dialog = await screen.findByRole("dialog");
      await choose(user, within(dialog).getByRole("combobox"), /Java developer/);
      await choose(user, within(dialog).getByRole("combobox", { name: /Ready to relocate/ }), "No");
      await user.click(within(dialog).getByRole("button", { name: "Put forward" }));
      expect(await within(dialog).findByText("The resume is missing.")).toBeTruthy();
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("shows how many open candidates the chosen job holds against a per-job limit", async () => {
      setup({ maxActiveJobs: null, activeJobs: 0, maxOpenPerJob: 5, jobs: [] });
      wrap(<MySubmissions />);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Put forward" }));
      const dialog = await screen.findByRole("dialog");
      expect(await within(dialog).findByText(/Open candidates allowed per job/)).toBeTruthy();
      await choose(user, within(dialog).getByRole("combobox"), /Java developer/);
      expect(await within(dialog).findByText(/Open candidates on this job/)).toBeTruthy();
      expect(within(dialog).getByText("0 of 5")).toBeTruthy();
    });
  });
});

describe("AssignedRequirements", () => {
  it("lists jobs with location, description and the main login's response controls", async () => {
    get({ "/vendor-portal/requirements": ok(page([requirement(), requirement({ id: "r2", title: "QA tester", location: null, description: null })])) });
    wrap(<AssignedRequirements />);
    const card = await screen.findByRole("article", { name: "Java developer" });
    expect(within(card).getByText("Pune")).toBeTruthy();
    expect(within(card).getByText("Build services.")).toBeTruthy();
    expect(within(card).getByRole("region", { name: "Your response to Java developer" })).toBeTruthy();
    const second = screen.getByRole("article", { name: "QA tester" });
    expect(within(second).getByText("No job description has been shared for this requirement yet.")).toBeTruthy();
  });

  it("hides the response controls for a recruiter seat", async () => {
    mocks.isMain = false;
    get({ "/vendor-portal/requirements": ok(page([requirement()])) });
    wrap(<AssignedRequirements />);
    await screen.findByRole("article", { name: "Java developer" });
    expect(screen.queryByRole("region", { name: /Your response/ })).toBeNull();
  });

  it("downloads one JD, all JDs, and toasts the API's sentence on failure", async () => {
    mocks.api.GET.mockImplementation((path: string) =>
      Promise.resolve(path === "/vendor-portal/requirements" ? ok(page([requirement()])) : ok(new Blob(["jd"]))),
    );
    wrap(<AssignedRequirements />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Download JD for Java developer" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Java developer-JD.txt"));
    await user.click(await screen.findByRole("button", { name: "Download all JDs" }));
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(expect.any(Blob), "Assigned-JDs.zip"));
    mocks.api.GET.mockImplementation((path: string) => Promise.resolve(path === "/vendor-portal/requirements" ? ok(page([requirement()])) : fail(500, "Zip failed.")));
    await user.click(screen.getByRole("button", { name: "Download all JDs" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith("Zip failed."));
    await user.click(screen.getByRole("button", { name: "Download JD for Java developer" }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledTimes(2));
  });

  it("hides Download all JDs when nothing is assigned, and shows empty, search-empty and error states", async () => {
    get({});
    wrap(<AssignedRequirements />);
    expect(await screen.findByText("No requirements assigned yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download all JDs" })).toBeNull();
    cleanup();
    mocks.q = new URLSearchParams("rq=zzz");
    wrap(<AssignedRequirements />);
    expect(await screen.findByText("No requirements match this search")).toBeTruthy();
    cleanup();
    get({ "/vendor-portal/requirements": fail(500, "Jobs are down.") });
    wrap(<AssignedRequirements />);
    expect(await screen.findByText("Jobs are down.")).toBeTruthy();
  });

  it("puts search and page into the URL under rq and rpage", async () => {
    get({ "/vendor-portal/requirements": ok({ items: [requirement()], total: 45, page: 1, pageSize: 20 }) });
    wrap(<AssignedRequirements />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Search requirements"), "java{Enter}");
    expect(mocks.setParams).toHaveBeenCalledWith({ rq: "java", rpage: null });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(mocks.setParams).toHaveBeenCalledWith({ rpage: "2" });
  });
});

describe("JobResponse", () => {
  it("shows Not answered yet, sends the answer with a trimmed note and toasts", async () => {
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<JobResponse requirement={requirement() as never} />);
    expect(screen.getByText("Not answered yet")).toBeTruthy();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Note for Java developer"), "  Can start now  ");
    await user.click(screen.getByRole("button", { name: "Accepted" }));
    await waitFor(() =>
      expect(mocks.api.PUT).toHaveBeenCalledWith("/vendor-portal/requirements/{id}/response", { params: { path: { id: "r1" } }, body: { response: "ACCEPTED", note: "Can start now" } }),
    );
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
  });

  it("sends a null note when empty and shows the earlier answer with its saved note", async () => {
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<JobResponse requirement={requirement({ myResponse: { response: "INTERESTED", note: "Maybe next week", respondedAt: "2026-11-09T10:00:00.000Z" } }) as never} />);
    expect(screen.getByText("Saved note: Maybe next week")).toBeTruthy();
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Note for Java developer"));
    await user.click(screen.getByRole("button", { name: "Declined" }));
    await waitFor(() =>
      expect(mocks.api.PUT).toHaveBeenCalledWith("/vendor-portal/requirements/{id}/response", { params: { path: { id: "r1" } }, body: { response: "DECLINED", note: null } }),
    );
  });

  it("shows the API's sentence when the answer is refused", async () => {
    mocks.api.PUT.mockResolvedValue(fail(409, "This job has closed."));
    wrap(<JobResponse requirement={requirement() as never} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Accepted" }));
    expect(await screen.findByText("This job has closed.")).toBeTruthy();
  });
});

describe("SubmitCandidateForm", () => {
  async function fillValid(user: ReturnType<typeof userEvent.setup>, resume: File = new File(["%PDF"], "cv.pdf", { type: "application/pdf" })) {
    await user.type(screen.getByLabelText(/^Full name/), "Deepa Candidate");
    await user.type(screen.getByLabelText(/^Mobile/), "9876543210");
    await user.type(screen.getByLabelText(/^Current location/), "Pune");
    await user.type(screen.getByLabelText("Experience in years"), "2");
    await user.type(screen.getByLabelText("Experience in months"), "3");
    await choose(user, screen.getByRole("combobox", { name: /Notice period/ }), "30 days");
    await user.type(screen.getByLabelText(/^Current CTC/), "240000");
    await user.upload(screen.getByLabelText(/^Resume/), resume);
    await user.click(screen.getByRole("checkbox"));
  }

  it("lists every missing required field and sends nothing", async () => {
    wrap(<SubmitCandidateForm />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Submit candidate" }));
    for (const text of [
      "Enter the full name.",
      "Enter the mobile number.",
      "Enter the current location.",
      "Enter the total experience (0 for a fresher).",
      "Enter the current CTC in rupees a year.",
      "Choose the notice period.",
      "Choose the resume.",
      "Confirm that the candidate agreed to be represented by your agency.",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("rejects bad experience and rupee amounts with their sentences", async () => {
    wrap(<SubmitCandidateForm />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Experience in years"), "51");
    await user.type(screen.getByLabelText(/^Current CTC/), "abc");
    await user.type(screen.getByLabelText(/^Expected CTC/), "xyz");
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    expect(screen.getByText("Enter whole years and months, up to 50 years.")).toBeTruthy();
    expect(screen.getByText("Enter the amount in rupees, like 240000.")).toBeTruthy();
    expect(screen.getByText("Enter the amount in rupees, like 300000.")).toBeTruthy();
  });

  it("refuses a resume of the wrong type or over 2 MB before any request", async () => {
    wrap(<SubmitCandidateForm />);
    const user = userEvent.setup({ applyAccept: false });
    await fillValid(user, new File(["x"], "cv.txt", { type: "text/plain" }));
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    expect(screen.getByText("The resume must be a PDF, DOC or DOCX file.")).toBeTruthy();
    await user.upload(screen.getByLabelText(/^Resume/), new File([new Uint8Array(3 * 1024 * 1024)], "cv.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    expect(screen.getByText("The resume must be 2 MB or smaller.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("sends the exact body without vendor, owner or stage, uploads the resume and clears the form", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "s9", name: "Deepa Candidate" }));
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<SubmitCandidateForm />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.type(screen.getByLabelText(/^Expected CTC/), "300000");
    await user.type(screen.getByLabelText("Email"), "deepa@example.com");
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/submissions", {
        body: {
          name: "Deepa Candidate",
          phone: "9876543210",
          email: "deepa@example.com",
          currentLocation: "Pune",
          experienceMonths: 27,
          currentCtcPaise: 24000000,
          expectedCtcPaise: 30000000,
          noticePeriodDays: 30,
          consent: true,
        },
      }),
    );
    await waitFor(() => expect(mocks.api.PUT).toHaveBeenCalledWith("/vendor-portal/submissions/{id}/resume", expect.objectContaining({ params: { path: { id: "s9" } } })));
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Candidate submitted."));
    await waitFor(() => expect((screen.getByLabelText(/^Full name/) as HTMLInputElement).value).toBe(""));
  });

  it("sends a null email and no expected CTC when left empty", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "s9", name: "Deepa Candidate" }));
    mocks.api.PUT.mockResolvedValue(ok({}));
    wrap(<SubmitCandidateForm />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    await waitFor(() => expect(mocks.api.POST).toHaveBeenCalled());
    const body = (mocks.api.POST.mock.calls[0]?.[1] as { body: Record<string, unknown> }).body;
    expect(body.email).toBeNull();
    expect(body.expectedCtcPaise).toBeNull();
  });

  it("shows the API's 409 (a phone or email already held) by the form and keeps what was typed", async () => {
    mocks.api.POST.mockResolvedValue(fail(409, "A candidate with this phone or email already exists."));
    wrap(<SubmitCandidateForm />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    expect(await screen.findByText("A candidate with this phone or email already exists.")).toBeTruthy();
    expect((screen.getByLabelText(/^Full name/) as HTMLInputElement).value).toBe("Deepa Candidate");
  });

  it("warns that the candidate was saved when the resume fails to upload, and clears the form", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "s9", name: "Deepa Candidate" }));
    mocks.api.PUT.mockResolvedValue(fail(413, "The file is too large."));
    wrap(<SubmitCandidateForm />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole("button", { name: "Submit candidate" }));
    await waitFor(() => expect(mocks.toast.warning).toHaveBeenCalledWith("Deepa Candidate was submitted, but the resume did not upload: The file is too large. Add it from My submissions."));
    await waitFor(() => expect((screen.getByLabelText(/^Full name/) as HTMLInputElement).value).toBe(""));
  });

  describe("with an assigned requirement", () => {
    const questions = [{ id: "q1", text: "Ready to relocate?", type: "YES_NO", mandatory: true }];
    beforeEach(() => {
      get({ "/vendor-portal/requirements": ok(page([requirement({ prescreenQuestions: questions })])) });
    });

    it("holds back a blank mandatory question", async () => {
      wrap(<SubmitCandidateForm />);
      const user = userEvent.setup();
      await choose(user, await screen.findByRole("combobox", { name: /Requirement/ }), /Java developer/);
      await fillValid(user);
      await user.click(screen.getByRole("button", { name: "Submit candidate" }));
      expect(await screen.findByText("Answer “Ready to relocate?”.")).toBeTruthy();
      expect(mocks.api.POST).not.toHaveBeenCalled();
    });

    it("puts the candidate forward with the answers after saving and uploading", async () => {
      mocks.api.POST.mockResolvedValueOnce(ok({ id: "s9", name: "Deepa Candidate" })).mockResolvedValueOnce(ok({ id: "s9", name: "Deepa Candidate" }));
      mocks.api.PUT.mockResolvedValue(ok({}));
      wrap(<SubmitCandidateForm />);
      const user = userEvent.setup();
      await choose(user, await screen.findByRole("combobox", { name: /Requirement/ }), /Java developer/);
      await choose(user, await screen.findByRole("combobox", { name: /Ready to relocate/ }), "Yes");
      await fillValid(user);
      await user.click(screen.getByRole("button", { name: "Submit candidate" }));
      await waitFor(() =>
        expect(mocks.api.POST).toHaveBeenLastCalledWith("/vendor-portal/submissions/{id}/submit", {
          params: { path: { id: "s9" } },
          body: { requirementId: "r1", answers: [{ questionId: "q1", answer: "YES" }] },
        }),
      );
      await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Candidate submitted."));
    });

    it("keeps the saved candidate when a gate refuses, offers Try again and then submits", async () => {
      mocks.api.POST
        .mockResolvedValueOnce(ok({ id: "s9", name: "Deepa Candidate" }))
        .mockResolvedValueOnce(fail(409, "Answer every question first."))
        .mockResolvedValueOnce(ok({ id: "s9", name: "Deepa Candidate" }));
      mocks.api.PUT.mockResolvedValue(ok({}));
      wrap(<SubmitCandidateForm />);
      const user = userEvent.setup();
      await choose(user, await screen.findByRole("combobox", { name: /Requirement/ }), /Java developer/);
      await choose(user, await screen.findByRole("combobox", { name: /Ready to relocate/ }), "Yes");
      await fillValid(user);
      await user.click(screen.getByRole("button", { name: "Submit candidate" }));
      const alert = await screen.findByText(/was saved, but not put forward\./);
      expect(alert.closest("[role=alert]")?.textContent).toContain("Answer every question first.");
      await user.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith("Deepa Candidate submitted."));
      expect(screen.queryByText(/was saved, but not put forward\./)).toBeNull();
    });

    it("shows the new sentence when Try again is refused again, and Dismiss closes the notice", async () => {
      mocks.api.POST
        .mockResolvedValueOnce(ok({ id: "s9", name: "Deepa Candidate" }))
        .mockResolvedValueOnce(fail(409, "Answer every question first."))
        .mockResolvedValueOnce(fail(409, "Still refused."));
      mocks.api.PUT.mockResolvedValue(ok({}));
      wrap(<SubmitCandidateForm />);
      const user = userEvent.setup();
      await choose(user, await screen.findByRole("combobox", { name: /Requirement/ }), /Java developer/);
      await choose(user, await screen.findByRole("combobox", { name: /Ready to relocate/ }), "Yes");
      await fillValid(user);
      await user.click(screen.getByRole("button", { name: "Submit candidate" }));
      await screen.findByText(/was saved, but not put forward\./);
      await user.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText(/Still refused\./)).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByText(/was saved, but not put forward\./)).toBeNull();
    });
  });
});

describe("RaiseTicketSheet", () => {
  const payout = { id: "p1", code: 3, candidateName: "Deepa Joined", amountPaise: 500000, dueOn: "2026-12-01" };

  function open(onRaised = vi.fn(), onOpenChange = vi.fn()) {
    get({
      "/vendor-portal/payouts": ok(page([payout, { ...payout, id: "p2", code: 4, candidateName: "Deepa Other" }])),
      "/vendor-portal/submissions": ok(page([])),
    });
    wrap(<RaiseTicketSheet open onOpenChange={onOpenChange} onRaised={onRaised} />);
    return { onRaised, onOpenChange };
  }

  it("asks for the payout before sending", async () => {
    open();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/^Subject/), "x");
    await user.type(screen.getByLabelText(/^What is wrong/), "y");
    await user.click(screen.getByRole("button", { name: "Raise ticket" }));
    expect(await screen.findByText("Choose the payout this is about.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("raises a payout ticket with the payout id, never the vendor id", async () => {
    mocks.api.POST.mockResolvedValue(ok({ id: "t1" }));
    const { onRaised } = open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Deepa Joined/ }));
    await user.type(screen.getByLabelText(/^Subject/), "  Payout not received ");
    await user.type(screen.getByLabelText(/^What is wrong/), " Still unpaid. ");
    await user.click(screen.getByRole("button", { name: "Raise ticket" }));
    await waitFor(() =>
      expect(mocks.api.POST).toHaveBeenCalledWith("/vendor-portal/tickets", { body: { kind: "PAYOUT", payoutId: "p1", subject: "Payout not received", description: "Still unpaid." } }),
    );
    await waitFor(() => expect(onRaised).toHaveBeenCalledWith({ id: "t1" }));
    expect(mocks.toast.success).toHaveBeenCalledWith("Ticket raised.");
  });

  it("filters payouts by typed name", async () => {
    open();
    const user = userEvent.setup();
    await screen.findByRole("button", { name: /Deepa Other/ });
    await user.type(screen.getByPlaceholderText("Search payouts by candidate name"), "joined");
    await waitFor(() => expect(screen.queryByRole("button", { name: /Deepa Other/ })).toBeNull());
    await user.type(screen.getByPlaceholderText("Search payouts by candidate name"), "zzz");
    expect(await screen.findByText("No payout matches.")).toBeTruthy();
  });

  it("asks for the candidate when none is chosen and says when none of the vendor's candidates match", async () => {
    mocks.api.POST.mockResolvedValue(fail(402, "Your plan has no tickets left."));
    open();
    const user = userEvent.setup();
    await choose(user, await screen.findByRole("combobox"), "Submission");
    await user.type(screen.getByLabelText(/^Subject/), "x");
    await user.type(screen.getByLabelText(/^What is wrong/), "y");
    await user.click(screen.getByRole("button", { name: "Raise ticket" }));
    expect(await screen.findByText("Choose the candidate this is about.")).toBeTruthy();
    expect(screen.getByText("No candidate of yours matches.")).toBeTruthy();
    expect(mocks.api.POST).not.toHaveBeenCalled();
  });

  it("cancels", async () => {
    const { onOpenChange } = open();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
