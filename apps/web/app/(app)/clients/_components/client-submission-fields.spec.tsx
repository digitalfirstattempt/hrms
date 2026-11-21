// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientSubmissionFields } from "./client-submission-fields";
import type { Client } from "./queries";

const mocks = vi.hoisted(() => ({ mutate: vi.fn() }));
vi.mock("./submission-fields-queries", () => ({ useSetClientSubmissionFields: () => ({ mutate: mocks.mutate, isPending: false, error: null }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

beforeEach(() => mocks.mutate.mockReset());
afterEach(cleanup);

const client = (fields: string[]) => ({ id: "c1", requiredSubmissionFields: fields }) as unknown as Client;

describe("ClientSubmissionFields (T-2322)", () => {
  it("lists a checkbox per allowed field with the saved ones ticked", () => {
    render(<ClientSubmissionFields client={client(["resume"])} canSet />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(7);
    expect((screen.getByRole("checkbox", { name: "resume" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "skills" }) as HTMLInputElement).checked).toBe(false);
  });

  it("keeps Save off until something changes, then sends the ticked keys in list order", async () => {
    const user = userEvent.setup();
    render(<ClientSubmissionFields client={client(["resume"])} canSet />);
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: "expected CTC" }));
    expect(save.disabled).toBe(false);
    await user.click(save);
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({ fields: ["expectedCtc", "resume"] });
  });

  it("sends an empty list when everything is unticked", async () => {
    const user = userEvent.setup();
    render(<ClientSubmissionFields client={client(["resume"])} canSet />);
    await user.click(screen.getByRole("checkbox", { name: "resume" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(mocks.mutate.mock.calls[0]?.[0]).toEqual({ fields: [] });
  });

  it("is a read-only list without checkboxes or Save for other roles", () => {
    render(<ClientSubmissionFields client={client(["noticePeriod", "resume"])} canSet={false} />);
    expect(screen.getByText("notice period, resume")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("shows nothing read-only when the client requires nothing", () => {
    const { container } = render(<ClientSubmissionFields client={client([])} canSet={false} />);
    expect(container.textContent).toBe("");
  });
});
