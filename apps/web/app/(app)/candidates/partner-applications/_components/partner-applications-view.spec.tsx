// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { formatDateTimeWithYear } from "@/lib/datetime";
import { installDomPolyfills } from "@/lib/testing/dom";
import type { PartnerApplication } from "./queries";

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  setParams: vi.fn(),
  usePartnerApplications: vi.fn(),
  list: { data: undefined as unknown, isPending: false, error: null as unknown, isFetching: false },
  setCall: vi.fn(),
  log: { data: { items: [] as unknown[], total: 0, page: 1, pageSize: 25 } as unknown, isPending: false, error: null as unknown },
}));

vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: "RECRUITER" }) }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ get: (key: string) => mocks.params[key] ?? "", page: 1, setParams: mocks.setParams }) }));
vi.mock("@/lib/pagination", () => ({ useClampPage: vi.fn() }));
vi.mock("./queries", () => ({
  usePartnerApplications: (params: unknown) => {
    mocks.usePartnerApplications(params);
    return mocks.list;
  },
  useSetPartnerCallStatus: () => ({ mutate: mocks.setCall, isPending: false, error: null }),
  usePartnerCallLog: () => mocks.log,
}));

import { PartnerApplicationsView, PartnerCallForm } from "./partner-applications-view";

const CALLED_AT = "2026-12-15T19:00:00.000Z";

function partner(over: Partial<PartnerApplication> = {}): PartnerApplication {
  return {
    id: "s1",
    stage: "INTERESTED",
    status: null,
    postInterviewStatus: null,
    postInterviewNote: null,
    customStage: null,
    rejectionReason: null,
    stageSince: "2026-12-10T10:00:00.000Z",
    candidate: { id: "c1", code: 7, name: "Deepa Rao", currentCompany: null, vendor: { id: "v1", code: 4, name: "Deepa Staffing" } },
    requirement: { id: "r1", code: 3, title: "Telecaller", client: { id: "k1", name: "Deepa Textiles" } },
    owner: { id: "u1", name: "Deepa" },
    createdAt: "2026-12-10T10:00:00.000Z",
    pendingRequest: null,
    joiningConfirmer: { id: "u2", name: "Deepa Manager" },
    confirmsJoined: false,
    clientFieldAnswers: [],
    clientFields: [],
    callStatus: null,
    callStatusAt: null,
    callStatusBy: null,
    pickedBy: null,
    pickedAt: null,
    canLogCall: true,
    ...over,
  };
}

function showList(items: PartnerApplication[]) {
  mocks.list = { data: { items, total: items.length, page: 1, pageSize: 25 }, isPending: false, error: null, isFetching: false };
  return render(
    <TooltipProvider>
      <PartnerApplicationsView />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  installDomPolyfills();
  mocks.params = {};
  mocks.setParams.mockReset();
  mocks.usePartnerApplications.mockReset();
  mocks.setCall.mockReset();
  mocks.log = { data: { items: [], total: 0, page: 1, pageSize: 25 }, isPending: false, error: null };
});
afterEach(cleanup);

describe("PartnerApplicationsView call status (T-2474)", () => {
  it("sends the call filter from the URL, and ignores an unknown one", () => {
    mocks.params = { call: "none" };
    showList([partner()]);
    expect(mocks.usePartnerApplications).toHaveBeenLastCalledWith(expect.objectContaining({ callStatus: "none" }));
    cleanup();
    mocks.params = { call: "BUSY" };
    showList([partner()]);
    expect(mocks.usePartnerApplications).toHaveBeenLastCalledWith(expect.objectContaining({ callStatus: undefined }));
  });

  it("the call status filter sets ?call and goes back to page one", async () => {
    const user = userEvent.setup();
    showList([partner()]);
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ call: "INTERESTED", page: null });
    await user.click(screen.getByRole("combobox", { name: "Filter by call status" }));
    await user.click(screen.getByRole("option", { name: "Not called yet" }));
    expect(mocks.setParams).toHaveBeenCalledWith({ call: "none", page: null });
  });

  it("shows Not called, Not picked and the aligned client for a row nobody called", () => {
    showList([partner()]);
    expect(screen.getByRole("columnheader", { name: "Call status" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Picked by" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Aligned client" })).toBeTruthy();
    expect(screen.getAllByText("Not called").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not picked").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa Textiles").length).toBeGreaterThan(0);
  });

  it("shows the badge, who set it and when, and who picked it", () => {
    showList([
      partner({
        callStatus: "CONTACTED",
        callStatusAt: CALLED_AT,
        callStatusBy: { id: "u3", name: "Deepa TL" },
        pickedBy: { id: "u4", name: "Deepa Recruiter" },
        pickedAt: CALLED_AT,
      }),
    ]);
    expect(screen.getAllByText("Connected").length).toBeGreaterThan(0);
    expect(screen.getAllByText(`Deepa TL · ${formatDateTimeWithYear(CALLED_AT)}`).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Deepa Recruiter").length).toBeGreaterThan(0);
  });

  it("an opened row has Log call and Call history when the API allows", async () => {
    const user = userEvent.setup();
    mocks.log = {
      data: {
        items: [{ id: "c1", fromStatus: null, toStatus: "NOT_CONNECTED", note: "Switched off", createdAt: CALLED_AT, changedBy: { id: "u1", name: "Deepa" } }],
        total: 1,
        page: 1,
        pageSize: 25,
      },
      isPending: false,
      error: null,
    };
    showList([partner()]);
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    expect(screen.getByRole("form", { name: "Log call for Deepa Rao" })).toBeTruthy();
    const history = screen.getByRole("region", { name: "Call history" });
    expect(within(history).getByText("Switched off")).toBeTruthy();
  });

  it("hides Log call when canLogCall is false, and still shows the history", async () => {
    const user = userEvent.setup();
    showList([partner({ canLogCall: false })]);
    await user.click(screen.getByRole("button", { name: "Open calls of Deepa Rao" }));
    expect(screen.queryByRole("form", { name: "Log call for Deepa Rao" })).toBeNull();
    expect(screen.getByText(/Only the recruiter of this application/)).toBeTruthy();
    expect(screen.getByText("No calls logged yet.")).toBeTruthy();
  });
});

describe("PartnerCallForm (T-2474)", () => {
  it("asks for a status first and sends nothing", async () => {
    const user = userEvent.setup();
    render(<PartnerCallForm row={partner()} />);
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(screen.getByText("Choose a call status.")).toBeTruthy();
    expect(mocks.setCall).not.toHaveBeenCalled();
  });

  it("refuses the current status", async () => {
    const user = userEvent.setup();
    render(<PartnerCallForm row={partner({ callStatus: "INTERESTED" })} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(screen.getByText("The call status is already Interested. Choose another one.")).toBeTruthy();
    expect(mocks.setCall).not.toHaveBeenCalled();
  });

  it("sends the status and the trimmed note for this submission", async () => {
    const user = userEvent.setup();
    render(<PartnerCallForm row={partner({ callStatus: "NOT_CONNECTED" })} />);
    await user.click(screen.getByRole("combobox", { name: "Call status" }));
    await user.click(screen.getByRole("option", { name: "Interested" }));
    await user.type(screen.getByRole("textbox", { name: /Note/ }), "  Wants Pune  ");
    await user.click(screen.getByRole("button", { name: "Log call" }));
    expect(mocks.setCall).toHaveBeenCalledWith({ id: "s1", body: { status: "INTERESTED", note: "Wants Pune" } }, expect.anything());
  });
});
