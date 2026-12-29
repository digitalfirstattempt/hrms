// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { OpenDepositForm } from "./open-deposit-form";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

describe("OpenDepositForm client picker (T-2444b)", () => {
  itPagesAndSearches(api.GET, {
    label: "Client",
    path: "/clients",
    row: (n) => ({ id: `c${n}`, name: `Deepa ${n}`, industry: "Retail", city: "Pune", status: "ACTIVE", approvalStatus: "APPROVED" }),
    show: () =>
      renderWithQuery(
        <Dialog open>
          <DialogContent>
            <OpenDepositForm onDone={vi.fn()} />
          </DialogContent>
        </Dialog>,
      ),
  });
});
