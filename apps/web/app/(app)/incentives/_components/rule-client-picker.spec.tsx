// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, vi } from "vitest";
import { installDomPolyfills } from "@/lib/testing/dom";
import { useState } from "react";
import type { PickerOption } from "@/components/patterns/option-picker";
import { renderWithQuery } from "@/lib/testing/paged-picker";
import { itPagesAndSearches } from "@/lib/testing/paged-picker-rules";
import { RuleClientPicker } from "./rule-client-picker";

const api = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

beforeEach(() => {
  installDomPolyfills();
  api.GET.mockReset();
});
afterEach(cleanup);

function Harness() {
  const [client, setClient] = useState<PickerOption | null>(null);
  return <RuleClientPicker selected={client} onSelect={setClient} />;
}

describe("RuleClientPicker (T-2444b)", () => {
  itPagesAndSearches(api.GET, { label: "Only for this client", path: "/clients", row: (n) => ({ id: `c${n}`, name: `Deepa ${n}`, industry: "Retail", city: "Pune", status: "ACTIVE", approvalStatus: "APPROVED" }), show: () => renderWithQuery(<Harness />) });
});
