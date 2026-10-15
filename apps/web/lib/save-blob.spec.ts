import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveBlob } from "./save-blob";

describe("saveBlob", () => {
  const link = { href: "", download: "", click: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    link.href = "";
    link.download = "";
    link.click.mockClear();
    vi.stubGlobal("document", { createElement: vi.fn(() => link) });
    vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:test"), revokeObjectURL: vi.fn() });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("clicks an anchor that points at the blob, named as asked", () => {
    saveBlob(new Blob(["a,b"], { type: "text/csv" }), "report.csv");
    expect(link.href).toBe("blob:test");
    expect(link.download).toBe("report.csv");
    expect(link.click).toHaveBeenCalledOnce();
  });

  it("keeps the object URL alive after the click and revokes it later", () => {
    saveBlob(new Blob(["x"]), "x.txt");
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(39_999);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:test");
  });
});
