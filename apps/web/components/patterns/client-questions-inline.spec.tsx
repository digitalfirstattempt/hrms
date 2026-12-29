// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { AddClientQuestionButton, ClientQuestionsList } from "@/components/patterns/client-questions-inline";

const mocks = vi.hoisted(() => ({
  role: "BOSS" as string,
  items: [] as unknown[],
  pending: false,
  error: null as Error | null,
  reads: [] as { clientId: string; enabled: boolean }[],
  create: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("@/lib/permissions", () => import("@/lib/testing/permissions"));
vi.mock("@/lib/session", () => ({ useCurrentUser: () => ({ id: "u1", role: mocks.role }) }));
vi.mock("@/components/patterns/client-custom-field-queries", () => ({
  useClientCustomFields: (clientId: string, enabled: boolean) => {
    mocks.reads.push({ clientId, enabled });
    return { data: mocks.pending ? undefined : { items: mocks.items }, error: mocks.error, isPending: mocks.pending, refetch: mocks.refetch };
  },
  useCreateClientCustomField: (clientId: string) => ({ mutate: (body: unknown, opts: unknown) => mocks.create(clientId, body, opts), isPending: false, error: null }),
  useUpdateClientCustomField: () => ({ mutate: vi.fn(), isPending: false, error: null }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const shift = { id: "f1", label: "Shift", type: "CHOICE", options: ["Day", "Night"], required: true, position: 0 };
const years = { id: "f2", label: "Years in sales", type: "NUMBER", options: [], required: false, position: 1 };
const night = { id: "f3", label: "Night shifts", type: "TEXT", options: [], required: true, position: 2 };

beforeEach(() => {
  installDomPolyfills();
  mocks.role = "BOSS";
  mocks.items = [shift, years];
  mocks.pending = false;
  mocks.error = null;
  mocks.reads = [];
  mocks.create.mockReset();
  mocks.refetch.mockReset();
  vi.mocked(toast.error).mockReset();
  vi.mocked(toast.success).mockReset();
});
afterEach(cleanup);

/** Opens the dialog, names the question and saves it. */
async function addQuestion(user: ReturnType<typeof userEvent.setup>, label: string, required = false) {
  await user.click(screen.getByRole("button", { name: /Add question/ }));
  await user.type(screen.getByLabelText(/^Name/), label);
  if (required) await user.click(screen.getByRole("checkbox", { name: /Required/ }));
  await user.click(screen.getByRole("button", { name: "Save" }));
}

describe("AddClientQuestionButton (T-2460)", () => {
  it.each(["BOSS", "MANAGER"])("shows for %s once a client is chosen", (role) => {
    mocks.role = role;
    render(<AddClientQuestionButton clientId="c1" />);
    expect(screen.getByRole("button", { name: /Add question/ })).toBeTruthy();
  });

  it.each(["TL", "RECRUITER", "ACCOUNTS"])("renders nothing for %s", (role) => {
    mocks.role = role;
    const { container } = render(<AddClientQuestionButton clientId="c1" />);
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing before a client is chosen", () => {
    const { container } = render(<AddClientQuestionButton clientId={null} />);
    expect(container.innerHTML).toBe("");
  });

  it("adds to the chosen client and hands the saved question on", async () => {
    mocks.create.mockImplementation((_id: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess(night));
    const onAdded = vi.fn();
    const user = userEvent.setup();
    render(<AddClientQuestionButton clientId="c1" onAdded={onAdded} />);
    await addQuestion(user, "Night shifts", true);
    expect(mocks.create.mock.calls[0]?.slice(0, 2)).toEqual(["c1", { label: "Night shifts", type: "TEXT", options: [], required: true }]);
    expect(onAdded).toHaveBeenCalledWith(night);
    expect(toast.success).toHaveBeenCalledWith("Field added.");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    [403, "You cannot change this client's fields."],
    [404, "Client not found."],
  ])("a %i from the API shows a toast, keeps the dialog open and adds nothing", async (status, message) => {
    mocks.create.mockImplementation((_id: string, _body: unknown, opts: { onError: (e: Error) => void }) => opts.onError(new ApiError(status, [message])));
    const onAdded = vi.fn();
    const user = userEvent.setup();
    render(<AddClientQuestionButton clientId="c1" onAdded={onAdded} />);
    await addQuestion(user, "Night shifts");
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(onAdded).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("is off with a hint when the client has the most questions", () => {
    render(<AddClientQuestionButton clientId="c1" disabled />);
    const button = screen.getByRole("button", { name: /Add question/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("At most 20 questions");
  });

  it("keeps the dialog's submit and Enter away from a form around it", async () => {
    mocks.create.mockImplementation((_id: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) => opts.onSuccess(night));
    const outerSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const outerKey = vi.fn();
    const user = userEvent.setup();
    render(
      <form onSubmit={outerSubmit} onKeyDown={(event) => event.key === "Enter" && outerKey()}>
        <AddClientQuestionButton clientId="c1" />
      </form>,
    );
    await user.click(screen.getByRole("button", { name: /Add question/ }));
    await user.type(screen.getByLabelText(/^Name/), "Night shifts{Enter}");
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(outerSubmit).not.toHaveBeenCalled();
    expect(outerKey).not.toHaveBeenCalled();
  });
});

describe("ClientQuestionsList (T-2460)", () => {
  it("lists the client's questions read-only: label, type and a Required badge", () => {
    render(<ClientQuestionsList clientId="c1" />);
    expect(screen.getByRole("region", { name: "Client questions" })).toBeTruthy();
    expect(screen.getByText("Shift")).toBeTruthy();
    expect(screen.getByText("Choice")).toBeTruthy();
    expect(screen.getByText("Years in sales")).toBeTruthy();
    expect(screen.getByText("Number")).toBeTruthy();
    expect(screen.getAllByText("Required")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Edit|Remove/ })).toBeNull();
    expect(mocks.reads.at(-1)).toEqual({ clientId: "c1", enabled: true });
  });

  it("says when the client has no questions yet, and still offers Add question", () => {
    mocks.items = [];
    render(<ClientQuestionsList clientId="c1" />);
    expect(screen.getByText("No client questions yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add question/ })).toBeTruthy();
  });

  it("shows a skeleton while loading", () => {
    mocks.pending = true;
    const { container } = render(<ClientQuestionsList clientId="c1" />);
    expect(container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    expect(screen.queryByText("No client questions yet")).toBeNull();
  });

  it("shows the API's sentence with a retry when the read fails", async () => {
    mocks.error = new ApiError(500, ["Something went wrong."]);
    const user = userEvent.setup();
    render(<ClientQuestionsList clientId="c1" />);
    expect(screen.getByText("Something went wrong.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Try again/ }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it("renders and reads nothing before a client is chosen", () => {
    const { container } = render(<ClientQuestionsList clientId={null} />);
    expect(container.innerHTML).toBe("");
    expect(mocks.reads.every((r) => !r.enabled)).toBe(true);
  });

  it.each(["TL", "RECRUITER", "ACCOUNTS"])("renders and reads nothing for %s (the API answers 403 to them)", (role) => {
    mocks.role = role;
    const { container } = render(<ClientQuestionsList clientId="c1" />);
    expect(container.innerHTML).toBe("");
    expect(mocks.reads.every((r) => !r.enabled)).toBe(true);
  });

  it("turns Add question off at the cap of 20", () => {
    mocks.items = Array.from({ length: 20 }, (_, i) => ({ ...years, id: `f${i}`, label: `Question ${i}` }));
    render(<ClientQuestionsList clientId="c1" />);
    expect((screen.getByRole("button", { name: /Add question/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the new question once it is saved (the save refreshes the client's list)", async () => {
    mocks.create.mockImplementation((_id: string, _body: unknown, opts: { onSuccess: (f: unknown) => void }) => {
      mocks.items = [...mocks.items, night];
      opts.onSuccess(night);
    });
    const user = userEvent.setup();
    const { rerender } = render(<ClientQuestionsList clientId="c1" />);
    await addQuestion(user, "Night shifts", true);
    // The real hook re-reads after the save's invalidation (client-custom-field-queries.spec.tsx); here a re-render stands in.
    rerender(<ClientQuestionsList clientId="c1" />);
    expect(screen.getByText("Night shifts")).toBeTruthy();
    expect(screen.getAllByText("Required")).toHaveLength(2);
  });
});
