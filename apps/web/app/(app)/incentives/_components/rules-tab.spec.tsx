// @vitest-environment jsdom
import { DEFAULT_PAGE_SIZE } from "@fa/shared";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { RulesTab } from "./rules-tab";

const mocks = vi.hoisted(() => ({
  page: 1,
  rules: vi.fn(),
  update: { mutate: vi.fn(), isPending: false },
  archive: { mutate: vi.fn(), isPending: false },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/api/client", () => ({ api: {} }));
vi.mock("@/lib/list-params", () => ({ useListParams: () => ({ page: mocks.page, searchParams: new URLSearchParams(), setParams: vi.fn() }) }));
vi.mock("./queries", () => ({
  useIncentiveRules: (p: unknown) => mocks.rules(p),
  useUpdateRule: () => mocks.update,
  useArchiveRule: () => mocks.archive,
}));
vi.mock("./rule-sheet", () => ({
  RuleSheet: ({ rule, open, onOpenChange }: { rule: { name: string } | null; open: boolean; onOpenChange: (o: boolean) => void }) =>
    open ? (
      <div data-testid="rule-sheet">
        {rule ? `editing ${rule.name}` : "adding"}
        <button onClick={() => onOpenChange(false)}>close sheet</button>
        <button onClick={() => onOpenChange(true)}>keep sheet</button>
      </div>
    ) : null,
}));

const rule = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  name: "Monthly bonus",
  kind: "PER_JOINING",
  roleScope: "RECRUITER",
  amountPaise: 500000,
  basisPoints: null,
  slabs: [],
  client: null,
  active: true,
  editable: true,
  activeFrom: "2026-10-01",
  createdBy: { name: "Deepa", role: "BOSS" },
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 20, total: items.length, ...over });
const result = (data: unknown, over: Record<string, unknown> = {}) => ({ data, isPending: false, error: null, isFetching: false, ...over });
const setParams = vi.fn();
const onAddingChange = vi.fn();
const show = (adding = false) => render(<RulesTab adding={adding} onAddingChange={onAddingChange} setParams={setParams} />);

beforeEach(() => {
  installDomPolyfills();
  vi.clearAllMocks();
  mocks.page = 1;
  mocks.update.isPending = false;
  mocks.archive.isPending = false;
  mocks.rules.mockReturnValue(result(page([rule()])));
});
afterEach(cleanup);

describe("RulesTab list", () => {
  it("lists a rule with what it pays, who it applies to and since when", () => {
    show();
    expect(screen.getByText("Monthly bonus")).toBeTruthy();
    expect(screen.getByText("Flat per joining")).toBeTruthy();
    expect(screen.getByText("₹5,000 per joining")).toBeTruthy();
    expect(screen.getByText("Every client")).toBeTruthy();
    expect(screen.getByText("Everyone · by Owner")).toBeTruthy();
    expect(screen.getByText("October 2026")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
  });

  it("names the client and the Manager's team for a Manager's rule, and shows Paused", () => {
    mocks.rules.mockReturnValue(result(page([rule({ client: { name: "Acme Textiles" }, active: false, createdBy: { name: "Meera", role: "MANAGER" }, roleScope: "TL" })])));
    show();
    expect(screen.getByText("Acme Textiles")).toBeTruthy();
    expect(screen.getByText("Meera's team · by Manager")).toBeTruthy();
    expect(screen.getByText("Team Lead")).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
  });

  it("asks for the page from the URL", () => {
    mocks.page = 2;
    show();
    expect(mocks.rules).toHaveBeenCalledWith({ page: 2, pageSize: DEFAULT_PAGE_SIZE });
  });

  it("shows a skeleton while loading, an error sentence on failure and No access on a 403", () => {
    mocks.rules.mockReturnValue(result(undefined, { isPending: true }));
    const { container } = show();
    expect(container.querySelector("[data-slot=skeleton]")).toBeTruthy();
    cleanup();
    mocks.rules.mockReturnValue(result(undefined, { error: new ApiError(500, ["Rules are unavailable."]) }));
    show();
    expect(screen.getByText("Rules are unavailable.")).toBeTruthy();
    cleanup();
    mocks.rules.mockReturnValue(result(undefined, { error: new ApiError(403, ["no"]) }));
    show();
    expect(screen.getByText("No access")).toBeTruthy();
  });

  it("explains an empty list", () => {
    mocks.rules.mockReturnValue(result(page([])));
    show();
    expect(screen.getByText("No incentive rules yet")).toBeTruthy();
  });

  it("sends a page past the end back and pages forward and back", () => {
    mocks.rules.mockReturnValue(result(page([], { page: 3, total: 10 })));
    show();
    expect(setParams).toHaveBeenCalledWith({ page: null });
    cleanup();
    setParams.mockClear();
    mocks.rules.mockReturnValue(result(page([rule()], { page: 2, total: 60 })));
    show();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(setParams).toHaveBeenCalledWith({ page: "3" });
    fireEvent.click(screen.getByRole("button", { name: /Previous/ }));
    expect(setParams).toHaveBeenCalledWith({ page: null });
  });
});

describe("RulesTab actions", () => {
  it("shows only 'Set by the Owner' for a rule the Manager cannot change", () => {
    mocks.rules.mockReturnValue(result(page([rule({ editable: false })])));
    show();
    expect(screen.getByText("Set by the Owner")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Monthly bonus" })).toBeNull();
  });

  it("opens the sheet to add when the header asks, and closes it", () => {
    show(true);
    expect(screen.getByTestId("rule-sheet").textContent).toContain("adding");
    fireEvent.click(screen.getByRole("button", { name: "keep sheet" }));
    expect(onAddingChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "close sheet" }));
    expect(onAddingChange).toHaveBeenCalledWith(false);
  });

  it("opens the sheet to edit a rule and closes it", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Edit Monthly bonus" }));
    expect(screen.getByTestId("rule-sheet").textContent).toContain("editing Monthly bonus");
    fireEvent.click(screen.getByRole("button", { name: "close sheet" }));
    expect(screen.queryByTestId("rule-sheet")).toBeNull();
  });

  it("pauses an active rule and says it raises nothing", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Pause Monthly bonus" }));
    const [vars, opts] = mocks.update.mutate.mock.calls[0];
    expect(vars).toEqual({ id: "r1", body: { active: false } });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Paused Monthly bonus. It raises nothing until you resume it.");
  });

  it("resumes a paused rule", () => {
    mocks.rules.mockReturnValue(result(page([rule({ active: false })])));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Resume Monthly bonus" }));
    const [vars, opts] = mocks.update.mutate.mock.calls[0];
    expect(vars.body).toEqual({ active: true });
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Resumed Monthly bonus.");
  });

  it("toasts the API's sentence when pausing is refused", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Pause Monthly bonus" }));
    mocks.update.mutate.mock.calls[0][1].onError(new ApiError(403, ["Only the Owner can change this rule."]));
    expect(toast.error).toHaveBeenCalledWith("Only the Owner can change this rule.");
  });

  it("disables pause while it runs", () => {
    mocks.update.isPending = true;
    show();
    expect((screen.getByRole("button", { name: "Pause Monthly bonus" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("RulesTab archive", () => {
  it("confirms, archives, toasts and closes", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Archive Monthly bonus" }));
    expect(screen.getByText("Archive Monthly bonus?")).toBeTruthy();
    expect(screen.getByText(/The incentives it already raised stay as they are/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archive rule" }));
    const [id, opts] = mocks.archive.mutate.mock.calls[0];
    expect(id).toBe("r1");
    opts.onSuccess();
    expect(toast.success).toHaveBeenCalledWith("Archived Monthly bonus.");
  });

  it("toasts the API's sentence when archiving fails", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Archive Monthly bonus" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive rule" }));
    mocks.archive.mutate.mock.calls[0][1].onError(new ApiError(409, ["Already archived."]));
    expect(toast.error).toHaveBeenCalledWith("Already archived.");
  });

  it("keeps the rule when the person backs out", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Archive Monthly bonus" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep rule" }));
    expect(mocks.archive.mutate).not.toHaveBeenCalled();
    expect(screen.queryByText("Archive Monthly bonus?")).toBeNull();
  });

  it("shows a busy label while archiving", () => {
    mocks.archive.isPending = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: "Archive Monthly bonus" }));
    expect((screen.getByRole("button", { name: "Archiving…" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
