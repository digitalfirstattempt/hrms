// @vitest-environment jsdom
import {
  CONSENT_PURPOSE_LABEL,
  CONSENT_SOURCE_LABEL,
  CONSENT_STATUS_LABEL,
  PRIVACY_REQUEST_KIND_LABEL,
  PRIVACY_REQUEST_STATUS_LABEL,
} from "@fa/shared";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { CandidatePrivacy } from "./candidate-privacy";

const queries = vi.hoisted(() => ({
  useCandidateConsent: vi.fn(),
  useCandidatePrivacyRequests: vi.fn(),
  useLogPrivacyRequest: vi.fn(),
  useRecordConsent: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("./queries", () => queries);
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("sonner", () => ({ toast }));

const purposes = (over: Record<string, unknown>[] = []) => [
  { purpose: "PROCESSING", status: null, source: null, since: null, recordedBy: null, note: null, ...over[0] },
  { purpose: "CLIENT_SHARING", status: null, source: null, since: null, recordedBy: null, note: null, ...over[1] },
];

const consent = (items = purposes(), erased = false) => ({ data: { purposes: items, erased }, isPending: false, error: null });

const request = (over: Record<string, unknown> = {}) => ({
  id: "q1",
  kind: "ACCESS",
  status: "OPEN",
  overdue: false,
  createdAt: "2026-11-01T10:00:00.000Z",
  dueAt: "2026-12-01T10:00:00.000Z",
  requestedBy: { id: "u1", name: "Deepa Recruiter" },
  resolutionNote: null,
  ...over,
});
const requests = (items: unknown[]) => ({ data: { items }, isPending: false, error: null });

const record = { mutate: vi.fn(), isPending: false, error: null as unknown };
const logReq = { mutate: vi.fn(), isPending: false, error: null as unknown };

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  record.isPending = false;
  record.error = null;
  logReq.isPending = false;
  logReq.error = null;
  queries.useRecordConsent.mockReturnValue(record);
  queries.useLogPrivacyRequest.mockReturnValue(logReq);
  queries.useCandidateConsent.mockReturnValue(consent());
  queries.useCandidatePrivacyRequests.mockReturnValue(requests([]));
});
afterEach(cleanup);

const choose = async (user: ReturnType<typeof userEvent.setup>, combo: RegExp, option: string) => {
  await user.click(screen.getByRole("combobox", { name: combo }));
  await user.click(await screen.findByRole("option", { name: option }));
};

describe("CandidatePrivacy consent", () => {
  it("shows the API's sentence when consent cannot load", () => {
    queries.useCandidateConsent.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(403, ["No consent access."]) });
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText("No consent access.")).toBeTruthy();
  });

  it("shows a placeholder while loading", () => {
    queries.useCandidateConsent.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
  });

  it("says nothing is recorded for a purpose with no answer", () => {
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getAllByText("Nothing recorded yet.")).toHaveLength(2);
  });

  it("prints source, who and note for a recorded answer, with its badge", () => {
    queries.useCandidateConsent.mockReturnValue(
      consent(
        purposes([
          { status: "GRANTED", source: "VERBAL", since: "2026-11-02T10:00:00.000Z", recordedBy: { id: "u1", name: "Deepa Recruiter" }, note: "On the phone" },
          { status: "WITHDRAWN", source: "EMAIL", since: "2026-11-03T10:00:00.000Z", recordedBy: null },
        ]),
      ),
    );
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText(new RegExp(`^${CONSENT_SOURCE_LABEL.VERBAL} · .* · Deepa Recruiter$`))).toBeTruthy();
    expect(screen.getByText(new RegExp(`^${CONSENT_SOURCE_LABEL.EMAIL} · [^·]*$`))).toBeTruthy();
    expect(screen.getByText("On the phone")).toBeTruthy();
    const [processing, sharing] = screen.getAllByRole("listitem");
    expect(within(processing).getByText(CONSENT_STATUS_LABEL.GRANTED)).toBeTruthy();
    expect(within(sharing).getByText(CONSENT_STATUS_LABEL.WITHDRAWN)).toBeTruthy();
  });

  it("says erased data cannot take more records, and offers no consent form", () => {
    queries.useCandidateConsent.mockReturnValue(consent(purposes(), true));
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText(/data was erased\. Nothing more can be recorded\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record consent" })).toBeNull();
  });

  it("offers no forms to someone who cannot log", () => {
    render(<CandidatePrivacy candidateId="c1" canLog={false} />);
    expect(screen.queryByRole("button", { name: "Record consent" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Log request" })).toBeNull();
  });

  it("records consent with the three choices and a note, null when blank", async () => {
    const user = userEvent.setup();
    render(<CandidatePrivacy candidateId="c1" canLog />);
    const submit = screen.getByRole("button", { name: "Record consent" });
    expect(submit).toHaveProperty("disabled", true);
    await choose(user, /What for/, CONSENT_PURPOSE_LABEL.CLIENT_SHARING);
    await choose(user, /Answer/, CONSENT_STATUS_LABEL.GRANTED);
    await choose(user, /How they told you/, CONSENT_SOURCE_LABEL.WHATSAPP);
    await user.click(submit);
    const [body, opts] = record.mutate.mock.calls[0];
    expect(body).toEqual({ id: "c1", purpose: "CLIENT_SHARING", status: "GRANTED", source: "WHATSAPP", note: null });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Consent recorded.");
  });

  it("sends the typed note", async () => {
    const user = userEvent.setup();
    render(<CandidatePrivacy candidateId="c1" canLog />);
    await choose(user, /What for/, CONSENT_PURPOSE_LABEL.PROCESSING);
    await choose(user, /Answer/, CONSENT_STATUS_LABEL.WITHDRAWN);
    await choose(user, /How they told you/, CONSENT_SOURCE_LABEL.WRITTEN);
    await user.type(screen.getByLabelText("Note", { selector: "#consent-note" }), "Signed form");
    await user.click(screen.getByRole("button", { name: "Record consent" }));
    expect(record.mutate.mock.calls[0][0]).toMatchObject({ status: "WITHDRAWN", note: "Signed form" });
    act(() => record.mutate.mock.calls[0][1].onSuccess());
    expect((screen.getByLabelText("Note", { selector: "#consent-note" }) as HTMLTextAreaElement).value).toBe("");
  });

  it("shows the API's refusal and a busy label", () => {
    record.error = new ApiError(409, ["Candidate data was erased."]);
    record.isPending = true;
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText("Candidate data was erased.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  });
});

describe("CandidatePrivacy data requests", () => {
  it("shows the API's sentence when requests cannot load", () => {
    queries.useCandidatePrivacyRequests.mockReturnValue({ data: undefined, isPending: false, error: new ApiError(500, ["Requests failed."]) });
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText("Requests failed.")).toBeTruthy();
  });

  it("shows a placeholder while loading", () => {
    queries.useCandidatePrivacyRequests.mockReturnValue({ data: undefined, isPending: true, error: null });
    const { container } = render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(container.querySelectorAll("[data-slot=skeleton]").length).toBeGreaterThan(0);
  });

  it("says there are no requests", () => {
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText("No requests.")).toBeTruthy();
  });

  it("lists an open request with its due day, and a warning badge", () => {
    queries.useCandidatePrivacyRequests.mockReturnValue(requests([request()]));
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText(PRIVACY_REQUEST_KIND_LABEL.ACCESS, { selector: "li span" })).toBeTruthy();
    expect(screen.getByText(/Logged .* by Deepa Recruiter · due /)).toBeTruthy();
    expect(screen.getByText(PRIVACY_REQUEST_STATUS_LABEL.OPEN)).toBeTruthy();
  });

  it("shows Overdue, a completed request with its resolution and a closed one", () => {
    queries.useCandidatePrivacyRequests.mockReturnValue(
      requests([
        request({ id: "q2", overdue: true }),
        request({ id: "q3", status: "COMPLETED", kind: "ERASURE", resolutionNote: "Erased on request." }),
        request({ id: "q4", status: "REJECTED" }),
      ]),
    );
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByText(PRIVACY_REQUEST_STATUS_LABEL.COMPLETED)).toBeTruthy();
    expect(screen.getByText(PRIVACY_REQUEST_STATUS_LABEL.REJECTED)).toBeTruthy();
    expect(screen.getByText("Erased on request.")).toBeTruthy();
    expect(screen.getAllByText(/Logged /)).toHaveLength(3);
    expect(screen.getAllByText(/due /)).toHaveLength(1);
  });

  it("logs a request with its kind and note, then clears the form and toasts", async () => {
    const user = userEvent.setup();
    render(<CandidatePrivacy candidateId="c1" canLog />);
    const submit = screen.getByRole("button", { name: "Log request" });
    expect(submit).toHaveProperty("disabled", true);
    await choose(user, /The candidate asks for/, PRIVACY_REQUEST_KIND_LABEL.ERASURE);
    await user.type(screen.getByLabelText("Note", { selector: "#request-note" }), "Wants it deleted");
    await user.click(submit);
    const [body, opts] = logReq.mutate.mock.calls[0];
    expect(body).toEqual({ id: "c1", kind: "ERASURE", note: "Wants it deleted" });
    act(() => opts.onSuccess());
    expect(toast.success).toHaveBeenCalledWith("Request logged. The Owner will answer it.");
    expect(screen.getByRole("combobox", { name: /The candidate asks for/ }).textContent).toBe("Choose");
  });

  it("sends a null note when none is typed", async () => {
    const user = userEvent.setup();
    render(<CandidatePrivacy candidateId="c1" canLog />);
    await choose(user, /The candidate asks for/, PRIVACY_REQUEST_KIND_LABEL.ACCESS);
    await user.click(screen.getByRole("button", { name: "Log request" }));
    expect(logReq.mutate.mock.calls[0][0]).toEqual({ id: "c1", kind: "ACCESS", note: null });
  });

  it("shows the API's refusal and a busy label", () => {
    logReq.error = new ApiError(409, ["An access request is already open."]);
    logReq.isPending = true;
    render(<CandidatePrivacy candidateId="c1" canLog />);
    expect(screen.getByText("An access request is already open.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Logging…" })).toHaveProperty("disabled", true);
  });
});
