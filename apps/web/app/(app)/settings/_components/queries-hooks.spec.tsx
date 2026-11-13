// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/errors";
import * as automation from "./automation-queries";
import * as branding from "./branding-queries";
import * as candidateField from "./candidate-field-queries";
import * as migration from "./data-migration-queries";
import * as recovery from "./data-recovery-queries";
import * as deductionOverride from "./deduction-override-queries";
import * as deduction from "./deduction-queries";
import * as earning from "./earning-queries";
import * as contribution from "./employer-contribution-queries";
import * as integration from "./integration-queries";
import * as permissions from "./permissions-queries";
import * as pipeline from "./pipeline-config-queries";
import * as privacy from "./privacy-queries";
import * as rejection from "./rejection-reason-queries";
import * as retention from "./retention-queries";
import * as security from "./session-security-queries";
import * as shift from "./shift-queries";
import * as tax from "./tax-queries";

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api }));

const ok = (data: unknown = {}) => Promise.resolve({ data, error: undefined, response: { ok: true, status: 200 } });
const fail = (status: number, message: string) => Promise.resolve({ data: undefined, error: { message }, response: { ok: false, status } });

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, Wrapper };
}

/** Renders a query hook and waits for it to load; hands back the client so a test can read the cache keys. */
async function load<A extends unknown[]>(hook: (...args: A) => { isSuccess: boolean }, ...args: A) {
  const { client, Wrapper } = wrapper();
  const view = renderHook(() => hook(...args), { wrapper: Wrapper });
  await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
  return client;
}

/** Runs a mutation hook once; resolves with the client so a test can see which caches went stale. */
async function run<V>(hook: () => { mutateAsync: (input: V) => Promise<unknown> }, input: V, seed: unknown[][] = []) {
  const { client, Wrapper } = wrapper();
  for (const key of seed) client.setQueryData(key, { items: [] });
  client.setQueryData(["untouched"], { keep: true });
  const view = renderHook(() => hook(), { wrapper: Wrapper });
  await act(async () => {
    await view.result.current.mutateAsync(input);
  });
  return client;
}
const stale = (client: QueryClient, key: unknown[]) => client.getQueryState(key)?.isInvalidated;
const keys = (client: QueryClient) => client.getQueryCache().getAll().map((q) => q.queryKey);
const form = (call: number, method: "POST" | "PUT" = "POST") => ((method === "POST" ? api.POST : api.PUT).mock.calls[call][1] as { bodySerializer: () => FormData }).bodySerializer();

beforeEach(() => {
  vi.clearAllMocks();
  for (const method of [api.GET, api.POST, api.PATCH, api.PUT, api.DELETE]) method.mockReturnValue(ok());
});

describe("automation queries", () => {
  it("lists rules, and sends a run or approval status only when one is picked", async () => {
    await load(automation.useAutomationRules, 2, 25);
    expect(api.GET).toHaveBeenCalledWith("/automation-rules", { params: { query: { page: 2, pageSize: 25 } } });
    await load(automation.useAutomationRuns, 1, 10, "");
    expect(api.GET).toHaveBeenCalledWith("/automation-runs", { params: { query: { page: 1, pageSize: 10 } } });
    await load(automation.useAutomationRuns, 1, 10, "FAILED");
    expect(api.GET).toHaveBeenCalledWith("/automation-runs", { params: { query: { page: 1, pageSize: 10, status: "FAILED" } } });
    await load(automation.useAutomationApprovals, 1, 10, "");
    expect(api.GET).toHaveBeenCalledWith("/automation-approvals", { params: { query: { page: 1, pageSize: 10 } } });
    await load(automation.useAutomationApprovals, 3, 10, "PENDING");
    expect(api.GET).toHaveBeenCalledWith("/automation-approvals", { params: { query: { page: 3, pageSize: 10, status: "PENDING" } } });
  });

  it("refreshes every automation list after any change, and picks pause or resume from the flag", async () => {
    const seed = [["automation", "rules", 1, 10], ["automation", "runs", 1, 10, ""]];
    const rule = { name: "Nudge Deepa" } as never;
    const client = await run(automation.useCreateAutomationRule, rule, seed);
    expect(api.POST).toHaveBeenCalledWith("/automation-rules", { body: rule });
    expect(stale(client, ["automation", "rules", 1, 10])).toBe(true);
    expect(stale(client, ["automation", "runs", 1, 10, ""])).toBe(true);
    expect(stale(client, ["untouched"])).toBe(false);
    await run(automation.useUpdateAutomationRule, { id: "r1", body: rule });
    expect(api.PATCH).toHaveBeenCalledWith("/automation-rules/{id}", { params: { path: { id: "r1" } }, body: rule });
    await run(automation.useSetAutomationRuleActive, { id: "r1", active: true });
    expect(api.POST).toHaveBeenLastCalledWith("/automation-rules/{id}/resume", { params: { path: { id: "r1" } } });
    await run(automation.useSetAutomationRuleActive, { id: "r1", active: false });
    expect(api.POST).toHaveBeenLastCalledWith("/automation-rules/{id}/pause", { params: { path: { id: "r1" } } });
    await run(automation.useArchiveAutomationRule, "r1");
    expect(api.POST).toHaveBeenLastCalledWith("/automation-rules/{id}/archive", { params: { path: { id: "r1" } } });
  });

  it("trims the approval note and drops it when blank", async () => {
    await run(automation.useDecideApproval, { id: "a1", approve: true, note: "  fine  " });
    expect(api.POST).toHaveBeenLastCalledWith("/automation-approvals/{id}/decide", { params: { path: { id: "a1" } }, body: { approve: true, note: "fine" } });
    await run(automation.useDecideApproval, { id: "a1", approve: false, note: "   " });
    expect(api.POST).toHaveBeenLastCalledWith("/automation-approvals/{id}/decide", { params: { path: { id: "a1" } }, body: { approve: false } });
  });

  it("surfaces an API refusal as an ApiError with the API's sentence", async () => {
    api.POST.mockReturnValue(fail(409, "Already decided."));
    const { Wrapper } = wrapper();
    const view = renderHook(() => automation.useDecideApproval(), { wrapper: Wrapper });
    await act(async () => {
      await view.result.current.mutateAsync({ id: "a1", approve: true, note: "" }).catch(() => undefined);
    });
    await waitFor(() => expect(view.result.current.error).toBeInstanceOf(ApiError));
    expect(view.result.current.error?.message).toBe("Already decided.");
  });
});

describe("branding queries", () => {
  it("loads the branding and the notification templates", async () => {
    await load(branding.useAgencyBranding);
    expect(api.GET).toHaveBeenCalledWith("/agency-branding");
    const client = await load(branding.useNotificationTemplates);
    expect(keys(client)).toEqual([["agency-branding", "templates"]]);
  });

  it("reads the logo as a data URL, and not at all while disabled", async () => {
    api.GET.mockReturnValue(Promise.resolve({ data: new Blob(["png"], { type: "image/png" }), error: undefined, response: { ok: true, status: 200 } }));
    const { Wrapper } = wrapper();
    const view = renderHook(() => branding.useAgencyLogo("v1", true), { wrapper: Wrapper });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(String(view.result.current.data)).toMatch(/^data:image\/png;base64,/);
    api.GET.mockClear();
    renderHook(() => branding.useAgencyLogo("v1", false), { wrapper: Wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("saves, removes and resets, refreshing the branding", async () => {
    const body = { displayName: "Deepa Staffing" } as never;
    const client = await run(branding.useSaveAgencyBranding, body, [["agency-branding"]]);
    expect(api.PUT).toHaveBeenCalledWith("/agency-branding", { body });
    expect(stale(client, ["agency-branding"])).toBe(true);
    await run(branding.useRemoveAgencyLogo, undefined);
    expect(api.DELETE).toHaveBeenCalledWith("/agency-branding/logo");
    await run(branding.useSaveNotificationTemplate, { key: "WELCOME", body: { subject: "Hi" } } as never);
    expect(api.PUT).toHaveBeenLastCalledWith("/agency-branding/templates/{key}", { params: { path: { key: "WELCOME" } }, body: { subject: "Hi" } });
    await run(branding.useResetNotificationTemplate, "WELCOME" as never);
    expect(api.POST).toHaveBeenLastCalledWith("/agency-branding/templates/{key}/reset", { params: { path: { key: "WELCOME" } } });
  });

  it("uploads the logo as multipart with the file attached", async () => {
    const file = new File(["png"], "logo.png", { type: "image/png" });
    await run(branding.useUploadAgencyLogo, file);
    expect(form(0, "PUT").get("file")).toBeInstanceOf(File);
  });
});

describe("candidate field, pipeline and rejection reason queries", () => {
  it("creates, updates and archives a candidate field", async () => {
    await run(candidateField.useCreateCandidateField, { label: "Notice period" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/candidate-fields", { body: { label: "Notice period" } });
    await run(candidateField.useUpdateCandidateField, { id: "f1", body: { label: "x" } } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/candidate-fields/{id}", { params: { path: { id: "f1" } }, body: { label: "x" } });
    await run(candidateField.useArchiveCandidateField, "f1");
    expect(api.POST).toHaveBeenLastCalledWith("/candidate-fields/{id}/archive", { params: { path: { id: "f1" } } });
  });

  it("updates one pipeline stage by its code", async () => {
    await run(pipeline.useUpdatePipelineStage, { stage: "SCREENED", body: { name: "Phone screen" } } as never);
    expect(api.PUT).toHaveBeenCalledWith("/pipeline-config/{stage}", { params: { path: { stage: "SCREENED" } }, body: { name: "Phone screen" } });
  });

  it("pages rejection reasons, honours enabled, and loads analytics", async () => {
    await load(rejection.useRejectionReasons, 2, 20);
    expect(api.GET).toHaveBeenCalledWith("/rejection-reasons", { params: { query: { page: 2, pageSize: 20 } } });
    api.GET.mockClear();
    const { Wrapper } = wrapper();
    renderHook(() => rejection.useRejectionReasons(1, 20, false), { wrapper: Wrapper });
    expect(api.GET).not.toHaveBeenCalled();
    await load(rejection.useRejectionAnalytics);
    expect(api.GET).toHaveBeenCalledWith("/rejection-reasons/analytics", { params: { query: {} } });
    await run(rejection.useCreateRejectionReason, { label: "Salary" } as never);
    await run(rejection.useUpdateRejectionReason, { id: "x1", body: { label: "Pay" } } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/rejection-reasons/{id}", { params: { path: { id: "x1" } }, body: { label: "Pay" } });
    await run(rejection.useArchiveRejectionReason, "x1");
    expect(api.POST).toHaveBeenLastCalledWith("/rejection-reasons/{id}/archive", { params: { path: { id: "x1" } } });
  });
});

describe("data migration queries", () => {
  it("loads the summary and one page of runs", async () => {
    await load(migration.useMigrationSummary);
    await load(migration.useMigrationRuns, 1, 10);
    expect(api.GET).toHaveBeenCalledWith("/data-migration/runs", { params: { query: { page: 1, pageSize: 10 } } });
  });

  it("sends the preview as a form with the entity and the file", async () => {
    const file = new File(["a,b"], "c.csv");
    await run(migration.usePreviewMigration, { entity: "CLIENTS", file } as never);
    const sent = form(0);
    expect(sent.get("entity")).toBe("CLIENTS");
    expect(sent.get("file")).toBeInstanceOf(File);
  });

  it("sends the import with its mapping, and adds the optional fields only when set", async () => {
    const file = new File(["a,b"], "c.csv");
    api.POST.mockReturnValue(ok({ validateOnly: true }));
    let client = await run(migration.useRunMigration, { entity: "CANDIDATES", file, mapping: { Name: "name" }, validateOnly: true } as never, [["clients"]]);
    let sent = form(0);
    expect(sent.get("mapping")).toBe('{"Name":"name"}');
    expect(sent.get("validateOnly")).toBe("true");
    expect(sent.has("consentSource")).toBe(false);
    expect(sent.has("updateExisting")).toBe(false);
    expect(stale(client, ["clients"])).toBe(false);
    api.POST.mockReturnValue(ok({ validateOnly: false }));
    client = await run(migration.useRunMigration, { entity: "CANDIDATES", file, mapping: {}, consentSource: "Walk-in", validateOnly: false, updateExisting: true } as never, [["clients"]]);
    sent = form(1);
    expect(sent.get("consentSource")).toBe("Walk-in");
    expect(sent.get("updateExisting")).toBe("true");
    expect(stale(client, ["clients"])).toBe(true);
  });

  it("downloads a report and undoes a run, refreshing the history when the undo is refused", async () => {
    await run(migration.useMigrationReport, "run1");
    expect(api.GET).toHaveBeenLastCalledWith("/data-migration/runs/{id}/report", { params: { path: { id: "run1" } }, parseAs: "blob" });
    const client = await run(migration.useUndoMigrationRun, { id: "run1", reason: "Wrong file" }, [["clients"]]);
    expect(api.POST).toHaveBeenLastCalledWith("/data-migration/runs/{id}/undo", { params: { path: { id: "run1" } }, body: { reason: "Wrong file" } });
    expect(stale(client, ["clients"])).toBe(true);

    api.POST.mockReturnValue(fail(409, "Already undone."));
    const { client: failing, Wrapper } = wrapper();
    failing.setQueryData(["data-migration", "runs"], { items: [] });
    const view = renderHook(() => migration.useUndoMigrationRun(), { wrapper: Wrapper });
    await act(async () => {
      await view.result.current.mutateAsync({ id: "run1", reason: "again" }).catch(() => undefined);
    });
    expect(stale(failing, ["data-migration", "runs"])).toBe(true);
  });
});

describe("data recovery queries", () => {
  it("lists exports, and picks the agency or platform endpoint for backups and restore tests", async () => {
    await load(recovery.useDataExports, 1, 10);
    expect(api.GET).toHaveBeenLastCalledWith("/data-recovery/exports", { params: { query: { page: 1, pageSize: 10 } } });
    await load(recovery.useDataBackups, "AGENCY", 1, 10);
    expect(api.GET).toHaveBeenLastCalledWith("/data-recovery/agency-backups", { params: { query: { page: 1, pageSize: 10 } } });
    await load(recovery.useDataBackups, "PLATFORM", 1, 10);
    expect(api.GET).toHaveBeenLastCalledWith("/data-recovery/backups", { params: { query: { page: 1, pageSize: 10 } } });
    await load(recovery.useRestoreTests, "AGENCY", 1, 10);
    expect(api.GET).toHaveBeenLastCalledWith("/data-recovery/agency-restore-tests", { params: { query: { page: 1, pageSize: 10 } } });
    await load(recovery.useRestoreTests, "PLATFORM", 1, 10);
    expect(api.GET).toHaveBeenLastCalledWith("/data-recovery/restore-tests", { params: { query: { page: 1, pageSize: 10 } } });
  });

  it("exports a dataset for a date range and refreshes the history", async () => {
    const client = await run(recovery.useExportDataset, { dataset: "CANDIDATES", from: "2026-04-01", to: "2026-04-30" } as never, [["data-recovery", "exports"]]);
    expect(api.GET).toHaveBeenLastCalledWith("/data-recovery/exports/{dataset}", { params: { path: { dataset: "CANDIDATES" }, query: { from: "2026-04-01", to: "2026-04-30" } }, parseAs: "blob" });
    expect(stale(client, ["data-recovery", "exports"])).toBe(true);
  });

  it("runs a backup and a restore test against the endpoint of its scope", async () => {
    await run(() => recovery.useRunBackup("AGENCY"), undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/data-recovery/agency-backups");
    await run(() => recovery.useRunBackup("PLATFORM"), undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/data-recovery/backups");
    await run(() => recovery.useRunRestoreTest("AGENCY"), "b1");
    expect(api.POST).toHaveBeenLastCalledWith("/data-recovery/agency-backups/{id}/restore-tests", { params: { path: { id: "b1" } } });
    await run(() => recovery.useRunRestoreTest("PLATFORM"), "b1");
    expect(api.POST).toHaveBeenLastCalledWith("/data-recovery/backups/{id}/restore-tests", { params: { path: { id: "b1" } } });
  });
});

type Writer = () => { mutateAsync: (input: never) => Promise<unknown> };
const cases: [string, string, string, (page: number, size: number) => { isSuccess: boolean }, (page: number, size: number) => { isSuccess: boolean }, Writer, Writer, Writer][] = [
  ["earning", "/earning-components", "earning-components", earning.useEarningComponents, earning.useEarningChanges, earning.useCreateEarning, earning.useUpdateEarning, earning.useArchiveEarning],
  ["deduction", "/deduction-components", "deduction-components", deduction.useDeductionComponents, deduction.useDeductionChanges, deduction.useCreateDeduction, deduction.useUpdateDeduction, deduction.useArchiveDeduction],
  ["override", "/deduction-overrides", "deduction-overrides", deductionOverride.useDeductionOverrides, deductionOverride.useDeductionOverrideChanges, deductionOverride.useCreateDeductionOverride, deductionOverride.useUpdateDeductionOverride, deductionOverride.useArchiveDeductionOverride],
];

describe("pay component queries", () => {
  for (const [name, path, slug, list, changes, create, update, archive] of cases) {
    it(`${name}: pages the list and change log, and every write refreshes its caches`, async () => {
      await load(list, 2, 20);
      expect(api.GET).toHaveBeenLastCalledWith(path, { params: { query: { page: 2, pageSize: 20 } } });
      await load(changes, 3, 5);
      expect(api.GET).toHaveBeenLastCalledWith(`${path}/changes`, { params: { query: { page: 3, pageSize: 5 } } });
      const seed = [[slug, "list", 1, 10]];
      let client = await run(create, { name: "Deepa" } as never, seed);
      expect(api.POST).toHaveBeenLastCalledWith(path, { body: { name: "Deepa" } });
      expect(stale(client, [slug, "list", 1, 10])).toBe(true);
      expect(stale(client, ["untouched"])).toBe(false);
      client = await run(update, { id: "c1", body: { name: "Deepa 2" } } as never, seed);
      expect(api.PATCH).toHaveBeenLastCalledWith(`${path}/{id}`, { params: { path: { id: "c1" } }, body: { name: "Deepa 2" } });
      expect(stale(client, [slug, "list", 1, 10])).toBe(true);
      client = await run(archive, "c1" as never, seed);
      expect(api.POST).toHaveBeenLastCalledWith(`${path}/{id}/archive`, { params: { path: { id: "c1" } } });
      expect(stale(client, [slug, "list", 1, 10])).toBe(true);
    });
  }
});

describe("employer contribution queries", () => {
  it("pages components, changes and exemptions, and previews only once a person is chosen", async () => {
    await load(contribution.useEmployerContributionComponents, 1, 10);
    await load(contribution.useEmployerContributionChanges, 1, 10);
    await load(contribution.useEmployerCostExemptions, 2, 15);
    expect(api.GET).toHaveBeenLastCalledWith("/employer-cost-exemptions", { params: { query: { page: 2, pageSize: 15 } } });
    await load(contribution.useEmployerCostPreview, "u1", "2026-04");
    expect(api.GET).toHaveBeenLastCalledWith("/employer-contribution-components/preview", { params: { query: { userId: "u1", month: "2026-04" } } });
    api.GET.mockClear();
    const { Wrapper } = wrapper();
    renderHook(() => contribution.useEmployerCostPreview(null, "2026-04"), { wrapper: Wrapper });
    expect(api.GET).not.toHaveBeenCalled();
  });

  it("creates, edits, revises, archives and exempts", async () => {
    await run(contribution.useCreateEmployerContribution, { name: "PF" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/employer-contribution-components", { body: { name: "PF" } });
    await run(contribution.useUpdateEmployerContribution, { id: "e1", body: { name: "PF 2" } } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/employer-contribution-components/{id}", { params: { path: { id: "e1" } }, body: { name: "PF 2" } });
    await run(contribution.useReviseEmployerContribution, { id: "e1", body: { rate: 12 } } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/employer-contribution-components/{id}/versions", { params: { path: { id: "e1" } }, body: { rate: 12 } });
    await run(contribution.useArchiveEmployerContribution, "e1");
    expect(api.POST).toHaveBeenLastCalledWith("/employer-contribution-components/{id}/archive", { params: { path: { id: "e1" } } });
    await run(contribution.useCreateEmployerCostExemption, { userId: "u1" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/employer-cost-exemptions", { body: { userId: "u1" } });
    await run(contribution.useArchiveEmployerCostExemption, "x1");
    expect(api.POST).toHaveBeenLastCalledWith("/employer-cost-exemptions/{id}/archive", { params: { path: { id: "x1" } } });
  });
});

describe("integration queries", () => {
  it("lists integrations and deliveries, sending the status only when one is picked", async () => {
    await load(integration.useIntegrations, 1, 10);
    await load(integration.useDeliveries, "i1", 1, 10, "");
    expect(api.GET).toHaveBeenLastCalledWith("/integrations/{id}/deliveries", { params: { path: { id: "i1" }, query: { page: 1, pageSize: 10 } } });
    await load(integration.useDeliveries, "i1", 2, 10, "FAILED");
    expect(api.GET).toHaveBeenLastCalledWith("/integrations/{id}/deliveries", { params: { path: { id: "i1" }, query: { page: 2, pageSize: 10, status: "FAILED" } } });
  });

  it("covers every write", async () => {
    await run(integration.useCreateIntegration, { name: "HRIS" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/integrations", { body: { name: "HRIS" } });
    await run(integration.useUpdateIntegration, { id: "i1", body: { name: "HRIS 2" } } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/integrations/{id}", { params: { path: { id: "i1" } }, body: { name: "HRIS 2" } });
    await run(integration.useSetIntegrationActive, { id: "i1", active: true });
    expect(api.POST).toHaveBeenLastCalledWith("/integrations/{id}/resume", { params: { path: { id: "i1" } } });
    await run(integration.useSetIntegrationActive, { id: "i1", active: false });
    expect(api.POST).toHaveBeenLastCalledWith("/integrations/{id}/pause", { params: { path: { id: "i1" } } });
    await run(integration.useArchiveIntegration, "i1");
    expect(api.POST).toHaveBeenLastCalledWith("/integrations/{id}/archive", { params: { path: { id: "i1" } } });
    await run(integration.useRotateSecret, "i1");
    expect(api.POST).toHaveBeenLastCalledWith("/integrations/{id}/rotate-secret", { params: { path: { id: "i1" } } });
    await run(integration.useSendTest, "i1");
    expect(api.POST).toHaveBeenLastCalledWith("/integrations/{id}/test", { params: { path: { id: "i1" } } });
    await run(integration.useRetryDelivery, { id: "i1", deliveryId: "d1" });
    expect(api.POST).toHaveBeenLastCalledWith("/integrations/{id}/deliveries/{deliveryId}/retry", { params: { path: { id: "i1", deliveryId: "d1" } } });
  });
});

describe("permissions queries", () => {
  it("loads overrides only for a chosen subject, and searches people with a six-row page", async () => {
    await load(permissions.usePermissionOverrides, { userId: "u1" } as never);
    expect(api.GET).toHaveBeenLastCalledWith("/permissions", { params: { query: { userId: "u1", pageSize: 100 } } });
    api.GET.mockClear();
    const { Wrapper } = wrapper();
    renderHook(() => permissions.usePermissionOverrides(null), { wrapper: Wrapper });
    expect(api.GET).not.toHaveBeenCalled();
    await load(permissions.usePermissionChanges, 1, 10);
    await load(permissions.usePermissionPeople, "dee");
    expect(api.GET).toHaveBeenLastCalledWith("/employees", { params: { query: { q: "dee", pageSize: 6 } } });
    await load(permissions.usePermissionPeople, "");
    expect(api.GET).toHaveBeenLastCalledWith("/employees", { params: { query: { q: undefined, pageSize: 6 } } });
  });

  it("sets one permission and refreshes the permission caches", async () => {
    const body = { userId: "u1", module: "CANDIDATES", action: "EXPORT", effect: "DENY" } as never;
    const client = await run(permissions.useSetPermission, body, [["permissions", "overrides", null]]);
    expect(api.PUT).toHaveBeenCalledWith("/permissions", { body });
    expect(stale(client, ["permissions", "overrides", null])).toBe(true);
  });
});

describe("privacy queries", () => {
  it("keys requests by status and sends it as given", async () => {
    const client = await load(privacy.usePrivacyRequests, undefined, 1);
    expect(keys(client)).toEqual([["privacy", "requests", "all", 1]]);
    await load(privacy.usePrivacyRequests, "OPEN" as never, 2);
    expect(api.GET).toHaveBeenLastCalledWith("/privacy/requests", { params: { query: { status: "OPEN", page: 2 } } });
    await load(privacy.usePrivacyReview, 3);
    expect(api.GET).toHaveBeenLastCalledWith("/privacy/review", { params: { query: { page: 3 } } });
  });

  it("completes or rejects a request and refreshes candidates too", async () => {
    const client = await run(privacy.useResolvePrivacyRequest, { id: "p1", action: "complete", note: null }, [["candidates", "list"]]);
    expect(api.POST).toHaveBeenLastCalledWith("/privacy/requests/{id}/complete", { params: { path: { id: "p1" } }, body: { note: null } });
    expect(stale(client, ["candidates", "list"])).toBe(true);
    await run(privacy.useResolvePrivacyRequest, { id: "p1", action: "reject", note: "Not verified" });
    expect(api.POST).toHaveBeenLastCalledWith("/privacy/requests/{id}/reject", { params: { path: { id: "p1" } }, body: { note: "Not verified" } });
  });

  it("fetches the data export for one request", async () => {
    api.GET.mockReturnValue(ok({ candidate: "Deepa" }));
    await expect(privacy.exportPrivacyData("p1")).resolves.toEqual({ candidate: "Deepa" });
    expect(api.GET).toHaveBeenCalledWith("/privacy/requests/{id}/export", { params: { path: { id: "p1" } } });
  });
});

describe("retention, security, shift and tax queries", () => {
  it("covers retention", async () => {
    await load(retention.useRetentionPolicies);
    await load(retention.useRetentionRuns, 1, 20);
    await run(retention.useSetRetentionPolicy, { dataClass: "LOGIN_RECORDS", days: 120 } as never);
    expect(api.PUT).toHaveBeenLastCalledWith("/retention/policies/{dataClass}", { params: { path: { dataClass: "LOGIN_RECORDS" } }, body: { days: 120 } });
    await run(retention.usePurgeExpired, undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/retention/purge");
  });

  it("covers sessions and sign-in records, using the all-staff endpoint for the Owner view", async () => {
    await load(security.useDeviceSessions, 1, 10);
    await load(security.useLoginRecords, { everyone: false, result: null, page: 1, pageSize: 10 });
    expect(api.GET).toHaveBeenLastCalledWith("/auth/login-records", expect.anything());
    await load(security.useLoginRecords, { everyone: true, result: "FAILED" as never, page: 1, pageSize: 10 });
    expect(api.GET).toHaveBeenLastCalledWith("/login-records", expect.anything());
    await run(security.useRevokeDevice, "s1");
    expect(api.POST).toHaveBeenLastCalledWith("/auth/sessions/{id}/revoke", { params: { path: { id: "s1" } } });
    await run(security.useRevokeOtherDevices, undefined);
    expect(api.POST).toHaveBeenLastCalledWith("/auth/sessions/revoke-others");
  });

  it("covers shifts", async () => {
    await load(shift.useShifts, 1, 10);
    await run(shift.useCreateShift, { name: "Day" } as never);
    expect(api.POST).toHaveBeenLastCalledWith("/shifts", { body: { name: "Day" } });
    await run(shift.useUpdateShift, { id: "s1", body: { name: "Night" } } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/shifts/{id}", { params: { path: { id: "s1" } }, body: { name: "Night" } });
    await run(shift.useArchiveShift, "s1");
    expect(api.POST).toHaveBeenLastCalledWith("/shifts/{id}/archive", { params: { path: { id: "s1" } } });
    await run(shift.useAssignShift, { id: "s1", userIds: ["u1", "u2"] });
    expect(api.POST).toHaveBeenLastCalledWith("/shifts/{id}/assign", { params: { path: { id: "s1" } }, body: { userIds: ["u1", "u2"] } });
  });

  it("covers tax, dropping an empty search", async () => {
    await load(tax.useTaxConfig);
    await load(tax.useTaxPeople, 1, 10, "dee");
    expect(api.GET).toHaveBeenLastCalledWith("/tax/people", { params: { query: { page: 1, pageSize: 10, q: "dee" } } });
    await load(tax.useTaxPeople, 1, 10, "");
    expect(api.GET).toHaveBeenLastCalledWith("/tax/people", { params: { query: { page: 1, pageSize: 10, q: undefined } } });
    await load(tax.useTaxChanges, 1, 10);
    await run(tax.useSaveTaxRules, { regime: "NEW", body: { slabs: [] } } as never);
    expect(api.PUT).toHaveBeenLastCalledWith("/tax/config/{regime}", { params: { path: { regime: "NEW" } }, body: { slabs: [] } });
    await run(tax.useSetPersonRegime, { userId: "u1", regime: "OLD" } as never);
    expect(api.PATCH).toHaveBeenLastCalledWith("/tax/people/{userId}", { params: { path: { userId: "u1" } }, body: { regime: "OLD" } });
  });
});
