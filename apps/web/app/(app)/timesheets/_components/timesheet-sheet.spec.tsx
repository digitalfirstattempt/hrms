// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { TimesheetSheet } from "./timesheet-sheet";

type Mutation = { mutate: ReturnType<typeof vi.fn>; isPending: boolean; error: Error | null; reset?: () => void };
const mut = (): Mutation => ({ mutate: vi.fn(), isPending: false, error: null, reset: vi.fn() });

const q = vi.hoisted(() => ({
  useTimesheet: vi.fn(),
  useVerifyTimesheet: vi.fn(),
  useReopenTimesheet: vi.fn(),
  useReverseTimesheetApproval: vi.fn(),
  useApproveTimesheet: vi.fn(),
  useDownloadTimesheetEvidence: vi.fn(),
  useUploadTimesheetEvidence: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const saveBlob = vi.hoisted(() => vi.fn());
vi.mock("./queries", () => q);
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/save-blob", () => ({ saveBlob }));
vi.mock("./day-editor", () => ({ DayEditor: () => <div data-testid="day-editor" /> }));
vi.mock("@/components/patterns/ticket-evidence", () => ({
  TicketEvidence: (props: {
    evidence: { id: string; fileName: string }[];
    canAdd: boolean;
    downloading: boolean;
    onDownload: (item: { id: string; fileName: string }) => void;
    upload: { mutate: (file: File, options: { onSuccess: () => void }) => void; isPending: boolean };
  }) => (
    <div data-testid="evidence" data-can-add={String(props.canAdd)}>
      {props.evidence.map((e) => (
        <button key={e.id} onClick={() => props.onDownload(e)}>
          download {e.fileName}
        </button>
      ))}
      <button onClick={() => props.upload.mutate(new File(["x"], "approval.pdf"), { onSuccess: () => undefined })}>upload</button>
    </div>
  ),
}));

let verify: Mutation;
let reopen: Mutation;
let reverse: Mutation;
let approve: Mutation;
let download: Mutation;
let upload: Mutation;
const onOpenChange = vi.fn();

const summary = { present: 18, halfDays: 2, absent: 1, leave: 2, holiday: 1, weekOff: 5, missing: 0, workedMinutes: 9990 };
const sheetData = (over: Record<string, unknown> = {}) => ({
  id: "t1",
  month: "2026-11",
  status: "DRAFT",
  updatedAt: "2026-11-30T10:00:00Z",
  employee: { name: "Deepa" },
  client: { name: "Deepa Textiles", code: 12 },
  deployment: { site: "Pune plant", startsOn: "2026-04-01", endsOn: null },
  summary,
  days: [
    { day: "2026-11-02", status: "PRESENT", workedMinutes: 510 },
    { day: "2026-11-03", status: "ABSENT", workedMinutes: null },
  ],
  verification: null,
  approval: null,
  evidence: [],
  changes: [
    { fromStatus: null, toStatus: "DRAFT", changedBy: { name: "Deepa" }, createdAt: "2026-11-01T04:00:00Z", note: null },
    { fromStatus: "DRAFT", toStatus: "VERIFIED", changedBy: { name: "Deepa Rao" }, createdAt: "2026-11-30T05:30:00Z", note: "Matched muster" },
  ],
  ...over,
});
const load = (over: Record<string, unknown> = {}) => q.useTimesheet.mockReturnValue({ data: sheetData(over), error: null, isPending: false });
const show = (props: { id?: string | null; mayWrite?: boolean } = {}) =>
  render(<TimesheetSheet id={props.id === undefined ? "t1" : props.id} mayWrite={props.mayWrite ?? true} onOpenChange={onOpenChange} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-30T19:00:00Z")); // 1 Dec in India
  verify = mut();
  reopen = mut();
  reverse = mut();
  approve = mut();
  download = mut();
  upload = mut();
  q.useVerifyTimesheet.mockReturnValue(verify);
  q.useReopenTimesheet.mockReturnValue(reopen);
  q.useReverseTimesheetApproval.mockReturnValue(reverse);
  q.useApproveTimesheet.mockReturnValue(approve);
  q.useDownloadTimesheetEvidence.mockReturnValue(download);
  q.useUploadTimesheetEvidence.mockReturnValue(upload);
  load();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ advanceTimers: () => undefined });

describe("TimesheetSheet states", () => {
  it("stays closed with no id", () => {
    q.useTimesheet.mockReturnValue({ data: undefined, error: null, isPending: false });
    show({ id: null });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows skeletons while loading", () => {
    q.useTimesheet.mockReturnValue({ data: undefined, error: null, isPending: true });
    show();
    expect(screen.getByText("Timesheet")).toBeTruthy();
    expect(document.querySelectorAll("[data-slot=skeleton]").length).toBe(2);
  });

  it("shows the API's sentence when it cannot load", () => {
    q.useTimesheet.mockReturnValue({ data: undefined, error: new ApiError(500, ["Timesheet failed."]), isPending: false });
    show();
    expect(screen.getByText("Timesheet failed.")).toBeTruthy();
  });

  it("tells the sheet nothing yet when pending is false but data is absent", () => {
    q.useTimesheet.mockReturnValue({ data: undefined, error: null, isPending: false });
    show();
    expect(document.querySelectorAll("[data-slot=skeleton]").length).toBe(2);
  });
});

describe("TimesheetSheet summary", () => {
  it("prints person, client code, site, month, status, counts, worked time and history newest first", () => {
    load({ status: "VERIFIED", verification: { by: { name: "Deepa Rao" }, at: "2026-11-30T05:30:00Z" } });
    show({ mayWrite: false });
    expect(screen.getByRole("heading", { name: "Deepa" })).toBeTruthy();
    expect(screen.getByText(/CLI-0012/)).toBeTruthy();
    expect(screen.getByText(/Pune plant · November 2026/)).toBeTruthy();
    expect(screen.getByText("18 present · 2 half · 1 absent · 2 leave · 1 holiday · 5 week off")).toBeTruthy();
    expect(screen.getByText("Worked 166h 30m")).toBeTruthy();
    expect(screen.getByText("Verified by Deepa Rao, 30 Nov 2026, 11:00 am")).toBeTruthy();
    const history = screen.getByRole("region", { name: "History" });
    const lines = Array.from(history.querySelectorAll("li")).map((li) => li.firstElementChild?.textContent);
    expect(lines).toEqual(["Draft to Verified", "Started as Draft"]);
    expect(screen.getByText("Matched muster")).toBeTruthy();
  });

  it("counts days still to record, singular and plural", () => {
    load({ summary: { ...summary, missing: 1 } });
    const { unmount } = show();
    expect(screen.getByText(/· 1 day still to record/)).toBeTruthy();
    unmount();
    load({ summary: { ...summary, missing: 3 } });
    show();
    expect(screen.getByText(/· 3 days still to record/)).toBeTruthy();
  });

  it("shows the client approval with its note, recorder and date", () => {
    load({
      status: "CLIENT_APPROVED",
      approval: { approverName: "Deepa Rao", approvedOn: "2026-11-30", note: "Signed copy", recordedBy: { name: "Deepa" }, recordedAt: "2026-11-30T05:30:00Z" },
    });
    show({ mayWrite: false });
    const section = screen.getByRole("region", { name: "Client approval" });
    expect(section.textContent).toContain("Approved by Deepa Rao on 30 Nov 2026");
    expect(section.textContent).toContain("Signed copy");
    expect(section.textContent).toContain("Recorded by Deepa, 30 Nov 2026, 11:00 am");
  });

  it("leaves the note out of an approval that has none", () => {
    load({ status: "CLIENT_APPROVED", approval: { approverName: "Deepa Rao", approvedOn: "2026-11-30", note: null, recordedBy: { name: "Deepa" }, recordedAt: "2026-11-30T05:30:00Z" } });
    show({ mayWrite: false });
    expect(screen.getByRole("region", { name: "Client approval" }).querySelectorAll("p").length).toBe(2);
  });

  it("lists the days read-only when the person may not write or it is no longer a draft", () => {
    show({ mayWrite: false });
    expect(screen.queryByTestId("day-editor")).toBeNull();
    expect(screen.getByText("2 Nov 2026")).toBeTruthy();
    expect(screen.getByText("Present · 8h 30m")).toBeTruthy();
    expect(screen.getByText("Absent")).toBeTruthy();
  });

  it("says no days are recorded", () => {
    load({ days: [] });
    show({ mayWrite: false });
    expect(screen.getByText("No days recorded.")).toBeTruthy();
  });

  it("shows no history rows' note when a step has none", () => {
    show();
    expect(screen.queryByText("null")).toBeNull();
  });
});

describe("TimesheetSheet draft", () => {
  it("gives a writer the day editor and Verify, but no evidence section", () => {
    show();
    expect(screen.getByTestId("day-editor")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verify timesheet" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Evidence" })).toBeNull();
  });

  it("verifies with the typed note and toasts", async () => {
    const user = setup();
    show();
    await user.type(screen.getByLabelText("Verification note"), "Checked muster");
    await user.click(screen.getByRole("button", { name: "Verify timesheet" }));
    const [body, opts] = verify.mutate.mock.calls[0];
    expect(body).toEqual({ id: "t1", note: "Checked muster" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Timesheet verified.");
  });

  it("blocks Verify while a day is unrecorded", () => {
    load({ summary: { ...summary, missing: 2 } });
    show();
    expect(screen.getByRole("button", { name: "Verify timesheet" })).toHaveProperty("disabled", true);
    expect(screen.getByText("Record and save every day first.")).toBeTruthy();
  });

  it("shows the API's refusal to verify (409) and a pending label", () => {
    verify.error = new ApiError(409, ["Day 2026-11-04 is not recorded."]);
    verify.isPending = true;
    show();
    expect(screen.getByText("Day 2026-11-04 is not recorded.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verifying…" })).toHaveProperty("disabled", true);
  });

  it("gives a reader no editor and no verify", () => {
    show({ mayWrite: false });
    expect(screen.queryByRole("button", { name: "Verify timesheet" })).toBeNull();
  });
});

describe("TimesheetSheet verified", () => {
  const verified = (over: Record<string, unknown> = {}) =>
    load({ status: "VERIFIED", evidence: [{ id: "e1", fileName: "client-ok.pdf", sizeBytes: 2048, createdAt: "2026-11-30T04:00:00Z" }], ...over });

  it("lets a writer add evidence and downloads a file through saveBlob", async () => {
    verified();
    const user = setup();
    show();
    expect(screen.getByTestId("evidence").getAttribute("data-can-add")).toBe("true");
    await user.click(screen.getByRole("button", { name: "download client-ok.pdf" }));
    const [body, opts] = download.mutate.mock.calls[0];
    expect(body).toEqual({ id: "t1", evidenceId: "e1" });
    const blob = new Blob(["x"]);
    opts.onSuccess(blob);
    expect(saveBlob).toHaveBeenCalledWith(blob, "client-ok.pdf");
    opts.onError(new ApiError(404, ["File not found."]));
    expect(toast.error).toHaveBeenCalledWith("File not found.");
  });

  it("forwards uploads to the upload mutation", async () => {
    verified();
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "upload" }));
    expect(upload.mutate.mock.calls[0][0].name).toBe("approval.pdf");
  });

  it("does not let a reader add evidence or approve", () => {
    verified();
    show({ mayWrite: false });
    expect(screen.getByTestId("evidence").getAttribute("data-can-add")).toBe("false");
    expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reopen to correct days" })).toBeNull();
  });

  it("records the client's approval with name, date in India and note", async () => {
    verified();
    const user = setup();
    show();
    expect((screen.getByLabelText(/^Approved on/) as HTMLInputElement).value).toBe("2026-12-01");
    expect(screen.getByLabelText(/^Approved on/).getAttribute("min")).toBe("2026-11-01");
    await user.type(screen.getByLabelText(/^Approved by/), "Deepa Rao");
    fireEvent.change(screen.getByLabelText(/^Approved on/), { target: { value: "2026-11-30" } });
    await user.type(screen.getByLabelText("Note"), "Signed copy");
    await user.click(screen.getByRole("button", { name: "Record approval" }));
    const [body, opts] = approve.mutate.mock.calls[0];
    expect(body).toEqual({ id: "t1", approverName: "Deepa Rao", approvedOn: "2026-11-30", note: "Signed copy" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Client approval recorded.");
  });

  it("needs a name and an evidence file before the approval can be recorded", async () => {
    verified({ evidence: [] });
    const user = setup();
    show();
    expect(screen.getByText("Attach the client's approval above first.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Approved by/), "Deepa Rao");
    expect(screen.getByRole("button", { name: "Record approval" })).toHaveProperty("disabled", true);
  });

  it("will not record an approval with a blank name", async () => {
    verified();
    const user = setup();
    show();
    await user.type(screen.getByLabelText(/^Approved by/), "   ");
    expect(screen.getByRole("button", { name: "Record approval" })).toHaveProperty("disabled", true);
  });

  it("shows the API's sentence for a refused approval and a pending label", () => {
    verified();
    approve.error = new ApiError(400, ["The approval date is after today."]);
    approve.isPending = true;
    show();
    expect(screen.getByText("The approval date is after today.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Recording…" })).toBeTruthy();
  });

  it("reopens to draft with a required reason", async () => {
    verified();
    const user = setup();
    show();
    await user.click(screen.getByRole("button", { name: "Reopen to correct days" }));
    expect(screen.getByRole("button", { name: "Reopen" })).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/^Why reopen/), "Wrong day");
    await user.click(screen.getByRole("button", { name: "Reopen" }));
    const [body, opts] = reopen.mutate.mock.calls[0];
    expect(body).toEqual({ id: "t1", note: "Wrong day" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Timesheet reopened as a draft.");
  });

  it("can back out of reopening and shows a refusal", async () => {
    verified();
    const user = setup();
    const { rerender } = show();
    await user.click(screen.getByRole("button", { name: "Reopen to correct days" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Reopen to correct days" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reopen to correct days" }));
    reopen.error = new ApiError(409, ["Already approved."]);
    reopen.isPending = true;
    rerender(<TimesheetSheet id="t1" mayWrite onOpenChange={onOpenChange} />);
    expect(screen.getByText("Already approved.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reopening…" })).toBeTruthy();
  });
});

describe("TimesheetSheet client approved", () => {
  const approved = () =>
    load({
      status: "CLIENT_APPROVED",
      evidence: [{ id: "e1", fileName: "client-ok.pdf", sizeBytes: 2048, createdAt: "2026-11-30T04:00:00Z" }],
      approval: { approverName: "Deepa Rao", approvedOn: "2026-11-30", note: null, recordedBy: { name: "Deepa" }, recordedAt: "2026-11-30T05:30:00Z" },
    });

  it("stops evidence being added and offers to reverse the approval", async () => {
    approved();
    const user = setup();
    show();
    expect(screen.getByTestId("evidence").getAttribute("data-can-add")).toBe("false");
    expect(screen.queryByRole("button", { name: "Record approval" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reverse approval to correct" }));
    expect(screen.getByText(/The cost sheet and the next invoice stop counting this month/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reverse approval" })).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText(/^Why reverse/), "Client changed hours");
    await user.click(screen.getByRole("button", { name: "Reverse approval" }));
    const [body, opts] = reverse.mutate.mock.calls[0];
    expect(body).toEqual({ id: "t1", note: "Client changed hours" });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Approval reversed. The timesheet is verified again.");
  });

  it("can back out, and shows the 409 when an invoice already bills the month", async () => {
    approved();
    const user = setup();
    const { rerender } = show();
    await user.click(screen.getByRole("button", { name: "Reverse approval to correct" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Reverse approval to correct" }));
    reverse.error = new ApiError(409, ["An invoice already bills this month."]);
    reverse.isPending = true;
    rerender(<TimesheetSheet id="t1" mayWrite onOpenChange={onOpenChange} />);
    expect(screen.getByText("An invoice already bills this month.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reversing…" })).toBeTruthy();
  });

  it("gives a reader no reverse button", () => {
    approved();
    show({ mayWrite: false });
    expect(screen.queryByRole("button", { name: "Reverse approval to correct" })).toBeNull();
  });
});
