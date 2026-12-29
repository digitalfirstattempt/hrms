// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { answerGets, apiOk, openPickers, pageOf, renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { NewMessageDialog } from "./new-message-dialog";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

const person = (n: number) => ({ id: `u${n}`, name: `Deepa ${n}`, role: "RECRUITER" });
const onPick = vi.fn();
const show = () => renderWithQuery(<NewMessageDialog open onOpenChange={vi.fn()} meId="u99" onPick={onPick} />);

describe("NewMessageDialog picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, { label: "To", path: "/employees", row: person, show, keepsChoice: false });

  it("leaves the caller out, goes on to the next page when they were its only row, and opens the picked person's chat", async () => {
    answerGets(api.GET, { "/employees": (q) => apiOk(q.page === 2 ? pageOf([person(1)], 2, 9) : pageOf([person(99)], 1, 9)) });
    show();
    openPickers();
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    fireEvent.click(await screen.findByText("Deepa 1"));
    expect(screen.queryByText("Deepa 99")).toBeNull();
    expect(onPick).toHaveBeenCalledWith("u1");
  });

  it("says so when the caller is the only person", async () => {
    answerGets(api.GET, { "/employees": () => apiOk(pageOf([person(99)], 1, 1)) });
    show();
    openPickers();
    expect(await screen.findByText("No one to message yet.")).toBeTruthy();
  });
});
