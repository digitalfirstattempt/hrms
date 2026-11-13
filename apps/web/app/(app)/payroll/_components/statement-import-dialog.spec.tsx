// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { installDomPolyfills } from "@/lib/testing/dom";
import { StatementImportDialog } from "./statement-import-dialog";

const mocks = vi.hoisted(() => ({ error: null as unknown }));
vi.mock("@/lib/pipeline-config", () => ({ useStageName: () => (s: string) => s }));
vi.mock("./disbursement-queries", () => ({
  useStatementImport: (dryRun: boolean) => ({
    mutate: vi.fn(),
    reset: vi.fn(),
    data: undefined,
    error: dryRun ? mocks.error : null,
    isPending: false,
    isSuccess: false,
  }),
}));

beforeEach(() => {
  installDomPolyfills();
  mocks.error = null;
});
afterEach(cleanup);

describe("StatementImportDialog", () => {
  it("shows why the API refused the file (T-1677)", () => {
    mocks.error = new ApiError(400, ["The file has no Narration column."]);
    render(<StatementImportDialog open onOpenChange={() => undefined} />);
    expect(screen.getByText("The file has no Narration column.")).toBeTruthy();
  });
});
