import { NotFoundException } from '@nestjs/common';
import { PLATFORM_AGENCY_ID } from '@fa/shared';
import { lockSupportRequest, supportResponse } from './support-data.js';
import { notifyAgencyOfStep, notifyPlatformOfRaise } from './support-notices.js';

const created = vi.hoisted(() => vi.fn());
vi.mock('../common/create-notifications.js', () => ({ createNotifications: created }));

const NOW = new Date('2026-11-13T06:00:00Z');
const row = (over: Record<string, unknown> = {}) => ({
  id: 's1', code: 4, category: 'BILLING', status: 'IN_PROGRESS', subject: 'Invoice question', description: 'd', createdAt: NOW,
  resolutionNote: null, resolvedAt: null,
  agency: { id: 'ag', code: 'AGY-0002', name: 'Acme' }, raisedBy: { id: 'u1', name: 'Deepa' }, assignedTo: { id: 'op', name: 'Operator' },
  evidence: [{ id: 'e1', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 3, byAgency: true, createdAt: NOW }],
  changes: [
    { id: 'c1', fromStatus: null, toStatus: 'OPEN', fromAssigneeId: null, toAssigneeId: null, note: null, byAgency: true, createdAt: NOW, changedBy: { id: 'u1', name: 'Deepa' }, toAssignee: null },
    { id: 'c2', fromStatus: 'OPEN', toStatus: 'IN_PROGRESS', fromAssigneeId: null, toAssigneeId: 'op', note: 'on it', byAgency: false, createdAt: NOW, changedBy: { id: 'op', name: 'Operator' }, toAssignee: { id: 'op', name: 'Operator' } },
  ],
  ...over,
});

describe('supportResponse', () => {
  it('never tells the agency which platform person has the request or who took a step', () => {
    const out = supportResponse(row() as never, 'agency', true);
    expect(out.assigned).toBe(true);
    expect(out.assignedTo).toBeNull();
    expect(out.steps[0].by).toEqual({ id: 'u1', name: 'Deepa' });
    expect(out.steps[1].by).toBeNull();
    expect(out.steps[1].assignedTo).toBeNull();
    expect(JSON.stringify(out)).not.toContain('Operator');
    expect(out.canAct).toBe(true);
  });

  it('shows the platform everyone, and whether a step changed the assignment', () => {
    const out = supportResponse(row({ resolvedAt: NOW }) as never, 'platform', false);
    expect(out.assignedTo).toEqual({ id: 'op', name: 'Operator' });
    expect(out.steps[1]).toMatchObject({ by: { name: 'Operator' }, assignedTo: { name: 'Operator' }, assignmentChanged: true });
    expect(out.steps[0].assignmentChanged).toBe(false);
    expect(out.resolvedAt).toBe(NOW.toISOString());
    expect(out.canAct).toBe(false);
  });

  it('says a request nobody has is not assigned', () => {
    expect(supportResponse(row({ assignedTo: null }) as never, 'platform', true).assigned).toBe(false);
  });
});

describe('lockSupportRequest', () => {
  it('returns the locked state and is 404 for a missing request', async () => {
    const mk = (rows: unknown[]) => ({ $queryRaw: vi.fn().mockResolvedValue(rows) }) as never;
    expect(await lockSupportRequest(mk([{ status: 'OPEN', assignedToId: null }]), 's1')).toEqual({ status: 'OPEN', assignedToId: null });
    await expect(lockSupportRequest(mk([]), 's1')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('support notices', () => {
  beforeEach(() => created.mockClear());

  it('tells every active platform admin once when a request is raised, naming the agency and subject', async () => {
    const tx = {
      supportRequest: { findUniqueOrThrow: vi.fn().mockResolvedValue({ code: 4, subject: 'Help', agency: { name: 'Acme' } }) },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]) },
    };
    await notifyPlatformOfRaise(tx as never, 's1');
    expect(tx.user.findMany.mock.calls[0][0].where).toEqual({ agencyId: PLATFORM_AGENCY_ID, role: 'BOSS', platformAdmin: true, archivedAt: null });
    const [, rows, opts] = created.mock.calls[0];
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'SUPPORT_REQUEST_RAISED', documentKey: 'support-request:s1:raised', message: 'Acme raised support request SUP-0004: Help' });
    expect(opts).toEqual({ skipDuplicates: true });
  });

  it.each([
    ['taken', 'IN_PROGRESS', 'is being looked at'],
    ['ended', 'RESOLVED', 'was resolved'],
    ['ended', 'CLOSED', 'was closed'],
  ] as const)('tells the raiser and the Owners of the request own agency only when the platform step is %s (%s)', async (step, status, text) => {
    const tx = {
      supportRequest: { findUniqueOrThrow: vi.fn().mockResolvedValue({ code: 4, subject: 'Help', status, agencyId: 'ag-9', raisedById: 'u1' }) },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'u1' }]) },
    };
    await notifyAgencyOfStep(tx as never, 's1', step);
    expect(tx.user.findMany.mock.calls[0][0].where).toEqual({ agencyId: 'ag-9', archivedAt: null, OR: [{ role: 'BOSS' }, { id: 'u1' }] });
    const row = created.mock.calls[0][1][0];
    expect(row).toMatchObject({ kind: 'SUPPORT_REQUEST_UPDATED', documentKey: `support-request:s1:${step}` });
    expect(row.message).toBe(`Your support request SUP-0004 (Help) ${text}.`);
  });
});
