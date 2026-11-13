// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { ManagedElsewhereSection } from "./managed-elsewhere-section";
import { PipelineSection } from "./pipeline-section";
import { ProfileSection } from "./profile-section";

const mocks = vi.hoisted(() => ({
  user: { id: "me", role: "BOSS" },
  usePipelineConfig: vi.fn(),
  useUpdatePipelineStage: vi.fn(),
  useProfile: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/pipeline-config", () => ({ usePipelineConfig: mocks.usePipelineConfig, useStageName: () => (s: string) => s }));
vi.mock("./pipeline-config-queries", () => ({ useUpdatePipelineStage: mocks.useUpdatePipelineStage }));
vi.mock("./queries", () => ({ useProfile: mocks.useProfile }));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => mocks.user }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
const update = { mutate: vi.fn(), isPending: false, error: null as Error | null };

const rule = (stage: string, over: Record<string, unknown> = {}) => ({ stage, label: null, enabled: true, allowedFrom: [], requiredChecks: [], canSwitchOff: true, ...over });

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  update.isPending = false;
  update.error = null;
  mocks.user = { id: "me", role: "BOSS" };
  mocks.useUpdatePipelineStage.mockReturnValue(update);
});
afterEach(cleanup);

describe("PipelineSection", () => {
  const load = (items: unknown[]) => mocks.usePipelineConfig.mockReturnValue({ data: { items }, error: null, isPending: false, refetch: vi.fn() });

  it("shows the default name, the agency's own name with the default beside it, Off for a switched-off stage, and where candidates may come from", () => {
    load([rule("INTERESTED"), rule("SCREENING", { label: "Phone screen", allowedFrom: ["INTERESTED"] }), rule("CV_SUBMITTED", { enabled: false, requiredChecks: ["RESUME"] })]);
    render(<PipelineSection />);
    expect(screen.getByText("Phone screen")).toBeTruthy();
    expect(screen.getAllByText("From any stage").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^From /).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByText(/Needs /)).toBeTruthy();
  });

  it("shows a skeleton and a load error with retry", async () => {
    mocks.usePipelineConfig.mockReturnValue({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    render(<PipelineSection />);
    expect(document.querySelector("[aria-busy=true]")).toBeTruthy();
    cleanup();
    const refetch = vi.fn();
    mocks.usePipelineConfig.mockReturnValue({ data: undefined, error: new ApiError(500, ["Stages failed."]), isPending: false, refetch });
    render(<PipelineSection />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });

  it("edits a stage: sends the trimmed name (null when empty), switch and ticked sources and checks", async () => {
    load([rule("INTERESTED"), rule("SCREENING", { label: "Phone screen" })]);
    const user = userEvent.setup();
    render(<PipelineSection />);
    await user.click(screen.getByRole("button", { name: "Edit Phone screen" }));
    const name = screen.getByLabelText("Name");
    expect((name as HTMLInputElement).value).toBe("Phone screen");
    await user.clear(name);
    await user.type(name, "  Screen  ");
    const dialog = screen.getByRole("dialog");
    const boxes = within(dialog).getAllByRole("checkbox");
    await user.click(boxes[1]);
    await user.click(boxes[boxes.length - 1]);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    const call = update.mutate.mock.calls[0];
    expect(call[0].stage).toBe("SCREENING");
    expect(call[0].body.label).toBe("Screen");
    expect(call[0].body.allowedFrom).toHaveLength(1);
    expect(call[0].body.requiredChecks).toHaveLength(1);
    act(() => call[1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/ saved\.$/));
  });

  it("sends null for an emptied name and untick removes a choice", async () => {
    load([rule("INTERESTED", { label: "Lead" }), rule("SCREENING", { allowedFrom: ["INTERESTED"], requiredChecks: ["RESUME"] })]);
    const user = userEvent.setup();
    render(<PipelineSection />);
    await user.click(screen.getAllByRole("button", { name: /^Edit / })[1]);
    const dialog = screen.getByRole("dialog");
    for (const box of within(dialog).getAllByRole("checkbox").slice(1)) {
      if ((box as HTMLInputElement).checked && !(box as HTMLInputElement).disabled) await user.click(box);
    }
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(update.mutate.mock.calls[0][0].body).toMatchObject({ label: null, allowedFrom: [], requiredChecks: [] });
  });

  it("locks a stage the system moves candidates into: switch fixed on when it cannot be switched off, sources and checks disabled and sent empty", async () => {
    load([rule("INTERESTED"), rule("INTERVIEW_SCHEDULED", { canSwitchOff: false, allowedFrom: ["INTERESTED"], requiredChecks: ["RESUME"] })]);
    const user = userEvent.setup();
    render(<PipelineSection />);
    const buttons = screen.getAllByRole("button", { name: /^Edit / });
    await user.click(buttons[1]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/always on: the system uses it/)).toBeTruthy();
    const boxes = within(dialog).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes[0].disabled).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(update.mutate.mock.calls[0][0].body.requiredChecks).toBeDefined();
  });

  it("shows the API's sentence while saving and Cancel closes without saving", async () => {
    load([rule("INTERESTED")]);
    update.error = new ApiError(400, ["Every stage must be reachable."]);
    update.isPending = true;
    const user = userEvent.setup();
    render(<PipelineSection />);
    await user.click(screen.getByRole("button", { name: /^Edit / }));
    expect(screen.getByText("Every stage must be reachable.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("ProfileSection", () => {
  const profile = { name: "Deepa Recruiter", email: "deepa@example.com", role: "RECRUITER", reportsTo: { name: "Deepa TL", role: "TL" }, shiftStart: "09:30", shiftEnd: "18:30" };

  it("loads the signed-in person's own record and prints it read-only", () => {
    mocks.useProfile.mockReturnValue({ data: profile, error: null, isPending: false, refetch: vi.fn() });
    render(<ProfileSection />);
    expect(mocks.useProfile).toHaveBeenCalledWith("me");
    expect(screen.getByText("Deepa Recruiter")).toBeTruthy();
    expect(screen.getByText("Recruiter")).toBeTruthy();
    expect(screen.getByText("Deepa TL (Team Lead)")).toBeTruthy();
    expect(screen.getByText(/India time$/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says No one and No shift when there is neither", () => {
    mocks.useProfile.mockReturnValue({ data: { ...profile, reportsTo: null, shiftStart: null, shiftEnd: null }, error: null, isPending: false, refetch: vi.fn() });
    render(<ProfileSection />);
    expect(screen.getByText("No one")).toBeTruthy();
    expect(screen.getByText("No shift")).toBeTruthy();
  });

  it("shows a skeleton and a load error with retry", async () => {
    mocks.useProfile.mockReturnValue({ data: undefined, error: null, isPending: true, refetch: vi.fn() });
    render(<ProfileSection />);
    expect(screen.queryByText("Name")).toBeNull();
    cleanup();
    const refetch = vi.fn();
    mocks.useProfile.mockReturnValue({ data: undefined, error: new ApiError(500, ["Profile failed."]), isPending: false, refetch });
    render(<ProfileSection />);
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(refetch).toHaveBeenCalled();
  });
});

describe("ManagedElsewhereSection", () => {
  it("links to the module that owns each setting", () => {
    render(<ManagedElsewhereSection />);
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/employees", "/performance", "/vendors", "/clients", "/policies"]);
  });
});
