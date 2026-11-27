// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOCUMENT_STATUS_LABEL, DocumentCard } from "./document-card";

// StatusBadge's file reads the agency's stage names through the API client; this card never shows a stage.
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (stage: string) => stage }));

afterEach(cleanup);

function names() {
  return screen.queryAllByRole("button").map((button) => button.textContent);
}

function button(name: string) {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

describe("DocumentCard", () => {
  it("shows the name, the masked number and the status pill", () => {
    render(<DocumentCard name="PAN card" maskedNumber="XXXXX1234F" status="pending" />);
    expect(screen.getByRole("article", { name: "PAN card" })).toBeTruthy();
    expect(screen.getByText("XXXXX1234F")).toBeTruthy();
    expect(screen.getByText("Pending review")).toBeTruthy();
  });

  it("marks a required document", () => {
    render(<DocumentCard name="PAN card" required status="pending" />);
    expect(screen.getByLabelText("required").textContent?.trim()).toBe("*");
  });

  it("has no required mark when optional", () => {
    render(<DocumentCard name="Photo" status="pending" />);
    expect(screen.queryByLabelText("required")).toBeNull();
  });

  it("shows — for a missing or empty number", () => {
    render(<DocumentCard name="Photo" maskedNumber="" status="verified" />);
    expect(screen.getByText("—")).toBeTruthy();
    cleanup();
    render(<DocumentCard name="Photo" status="verified" />);
    expect(screen.getByText("—")).toBeTruthy();
  });

  it.each([
    ["pending", "Pending review", "text-warning"],
    ["verified", "Verified", "text-success"],
    ["rejected", "Rejected", "text-danger"],
  ] as const)("labels %s as %s in its tone", (status, label, tone) => {
    render(<DocumentCard name="PAN card" status={status} />);
    expect(screen.getByText(label).className).toContain(tone);
    expect(DOCUMENT_STATUS_LABEL[status]).toBe(label);
  });

  it("shows the thumbnail when given and the file icon otherwise", () => {
    const { container, rerender } = render(<DocumentCard name="PAN card" status="pending" thumbnailUrl="https://files.example/pan.png" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("https://files.example/pan.png");
    rerender(<DocumentCard name="PAN card" status="pending" thumbnailUrl={null} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("has no buttons without handlers", () => {
    render(<DocumentCard name="PAN card" status="verified" />);
    expect(names()).toEqual([]);
  });

  it("shows only the buttons whose handler is passed", () => {
    render(<DocumentCard name="PAN card" status="pending" onView={() => undefined} onReject={() => undefined} />);
    expect(names()).toEqual(["View", "Reject"]);
    cleanup();
    render(<DocumentCard name="PAN card" status="pending" onDownload={() => undefined} onVerify={() => undefined} />);
    expect(names()).toEqual(["Download", "Verify"]);
  });

  it("runs each handler from its button and colours Verify green", async () => {
    const handlers = { onView: vi.fn(), onDownload: vi.fn(), onVerify: vi.fn(), onReject: vi.fn() };
    const user = userEvent.setup();
    render(<DocumentCard name="PAN card" status="pending" {...handlers} />);
    expect(names()).toEqual(["View", "Download", "Verify", "Reject"]);
    await user.click(button("View"));
    expect(handlers.onView).toHaveBeenCalledTimes(1);
    await user.click(button("Download"));
    expect(handlers.onDownload).toHaveBeenCalledTimes(1);
    await user.click(button("Verify"));
    expect(handlers.onVerify).toHaveBeenCalledTimes(1);
    await user.click(button("Reject"));
    expect(handlers.onReject).toHaveBeenCalledTimes(1);
    expect(button("Verify").className).toContain("bg-success");
  });

  it("while verifying says so and disables both review buttons, not View or Download", async () => {
    const onReject = vi.fn();
    const user = userEvent.setup();
    render(
      <DocumentCard
        name="PAN card"
        status="pending"
        onView={() => undefined}
        onDownload={() => undefined}
        onVerify={() => undefined}
        onReject={onReject}
        verifying
      />,
    );
    expect(button("Verifying…").disabled).toBe(true);
    expect(button("Reject").disabled).toBe(true);
    expect(button("View").disabled).toBe(false);
    expect(button("Download").disabled).toBe(false);
    await user.click(button("Reject"));
    expect(onReject).not.toHaveBeenCalled();
  });

  it("while rejecting says so and disables Verify", () => {
    render(<DocumentCard name="PAN card" status="pending" onVerify={() => undefined} onReject={() => undefined} rejecting />);
    expect(button("Rejecting…").disabled).toBe(true);
    expect(button("Verify").disabled).toBe(true);
  });
});
