// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocRequestFiles } from "./doc-request-files";

afterEach(cleanup);

const FILES = [
  { id: "f1", version: 1, fileName: "pan.pdf", sizeBytes: 2048, uploadedAt: "2026-10-09T10:00:00.000Z" },
  { id: "f2", version: 2, fileName: "pan-new.pdf", sizeBytes: 4096, uploadedAt: "2026-10-10T10:00:00.000Z" },
];

describe("DocRequestFiles", () => {
  it("says nothing was sent when there are no files", () => {
    render(<DocRequestFiles files={[]} downloading={false} onDownload={vi.fn()} />);
    expect(screen.getByText("No file sent yet.")).toBeTruthy();
  });

  it("lists every version and downloads the one chosen", async () => {
    const onDownload = vi.fn();
    render(<DocRequestFiles files={FILES} downloading={false} onDownload={onDownload} />);
    expect(screen.getByText("Version 1: pan.pdf")).toBeTruthy();
    expect(screen.getByText("Version 2: pan-new.pdf")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "Download version 2, pan-new.pdf" }));
    expect(onDownload).toHaveBeenCalledWith(FILES[1]);
  });

  it("disables every download while one runs", () => {
    render(<DocRequestFiles files={FILES} downloading onDownload={vi.fn()} />);
    for (const button of screen.getAllByRole("button")) expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
