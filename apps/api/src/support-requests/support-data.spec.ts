import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import {
  lockSupportRequest,
  SUPPORT_NOT_FOUND,
  supportResponse,
  type SupportRow,
} from './support-data.js';

const AGENCY_PERSON = { id: 'u-agency', name: 'Deepa' };
const PLATFORM_PERSON = { id: 'u-platform', name: 'Deepa Platform' };

function row(over: Partial<SupportRow> = {}): SupportRow {
  return {
    id: 'sr-1',
    code: 12,
    category: 'BILLING',
    status: 'OPEN',
    subject: 'Subject',
    description: 'Description',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    resolutionNote: null,
    resolvedAt: null,
    agency: { id: 'ag-1', code: 3, name: 'Deepa Staffing' },
    raisedBy: AGENCY_PERSON,
    assignedTo: null,
    evidence: [],
    changes: [],
    ...over,
  } as SupportRow;
}

type Step = SupportRow['changes'][number];
function step(over: Partial<Step> = {}): Step {
  return {
    id: 'st-1',
    fromStatus: 'OPEN',
    toStatus: 'IN_PROGRESS',
    fromAssigneeId: null,
    toAssigneeId: null,
    note: 'a note',
    byAgency: false,
    createdAt: new Date('2026-12-02T10:00:00.000Z'),
    changedBy: PLATFORM_PERSON,
    toAssignee: PLATFORM_PERSON,
    ...over,
  } as Step;
}

describe('supportResponse steps', () => {
  it('the agency view hides the platform person on a platform step but keeps note and status', () => {
    const out = supportResponse(row({ changes: [step()] }), 'agency', false);
    expect(out.steps[0]).toMatchObject({
      by: null,
      assignedTo: null,
      note: 'a note',
      toStatus: 'IN_PROGRESS',
      byAgency: false,
      at: '2026-12-02T10:00:00.000Z',
    });
  });

  it("the agency view shows the author of the agency's own step", () => {
    const out = supportResponse(
      row({ changes: [step({ byAgency: true, changedBy: AGENCY_PERSON })] }),
      'agency',
      true,
    );
    expect(out.steps[0]?.by).toEqual(AGENCY_PERSON);
    expect(out.steps[0]?.assignedTo).toBeNull();
  });

  it('the platform view shows the author, the step assignee and the request assignee', () => {
    const out = supportResponse(
      row({ changes: [step()], assignedTo: PLATFORM_PERSON }),
      'platform',
      true,
    );
    expect(out.steps[0]?.by).toEqual(PLATFORM_PERSON);
    expect(out.steps[0]?.assignedTo).toEqual(PLATFORM_PERSON);
    expect(out.assignedTo).toEqual(PLATFORM_PERSON);
    expect(out.assigned).toBe(true);
  });

  it('the platform view shows the author of an agency step too', () => {
    const out = supportResponse(
      row({ changes: [step({ byAgency: true, changedBy: AGENCY_PERSON })] }),
      'platform',
      true,
    );
    expect(out.steps[0]?.by).toEqual(AGENCY_PERSON);
  });

  it('assignmentChanged compares the two assignee ids', () => {
    const changed = (from: string | null, to: string | null) =>
      supportResponse(
        row({
          changes: [step({ fromAssigneeId: from, toAssigneeId: to })],
        }),
        'platform',
        true,
      ).steps[0]?.assignmentChanged;
    expect(changed(null, null)).toBe(false);
    expect(changed(null, 'p1')).toBe(true);
    expect(changed('p1', null)).toBe(true);
    expect(changed('p1', 'p1')).toBe(false);
  });

  it('keeps step order as given', () => {
    const out = supportResponse(
      row({ changes: [step({ id: 'a' }), step({ id: 'b' })] }),
      'agency',
      false,
    );
    expect(out.steps.map((s) => s.id)).toEqual(['a', 'b']);
  });
});

describe('supportResponse request fields', () => {
  it('the agency view nulls the assignee but keeps the assigned flag', () => {
    const assigned = supportResponse(
      row({ assignedTo: PLATFORM_PERSON }),
      'agency',
      true,
    );
    expect(assigned.assigned).toBe(true);
    expect(assigned.assignedTo).toBeNull();
    const free = supportResponse(row(), 'agency', true);
    expect(free.assigned).toBe(false);
    expect(free.assignedTo).toBeNull();
  });

  it('resolvedAt is null while open and an ISO string once set', () => {
    expect(supportResponse(row(), 'agency', false).resolvedAt).toBeNull();
    expect(
      supportResponse(
        row({ resolvedAt: new Date('2026-12-03T00:00:00.000Z') }),
        'agency',
        false,
      ).resolvedAt,
    ).toBe('2026-12-03T00:00:00.000Z');
  });

  it('passes canAct through and maps the plain fields', () => {
    expect(supportResponse(row(), 'agency', false).canAct).toBe(false);
    const out = supportResponse(row(), 'agency', true);
    expect(out.canAct).toBe(true);
    expect(out).toMatchObject({
      id: 'sr-1',
      code: 12,
      category: 'BILLING',
      status: 'OPEN',
      subject: 'Subject',
      description: 'Description',
      createdAt: '2026-12-01T10:00:00.000Z',
      agency: { id: 'ag-1', code: 3, name: 'Deepa Staffing' },
      raisedBy: AGENCY_PERSON,
    });
  });

  it('maps evidence createdAt to uploadedAt and never leaks a storage key', () => {
    const out = supportResponse(
      row({
        evidence: [
          {
            id: 'ev-1',
            fileName: 'a.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 10,
            byAgency: true,
            createdAt: new Date('2026-12-04T00:00:00.000Z'),
            key: 'secret.pdf',
          } as SupportRow['evidence'][number],
        ],
      }),
      'agency',
      false,
    );
    expect(out.evidence).toEqual([
      {
        id: 'ev-1',
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 10,
        uploadedAt: '2026-12-04T00:00:00.000Z',
        byAgency: true,
      },
    ]);
  });
});

describe('lockSupportRequest', () => {
  const txWith = (rows: unknown[]) => {
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    return {
      tx: { $queryRaw } as unknown as Prisma.TransactionClient,
      $queryRaw,
    };
  };

  it('returns the locked status and assignee', async () => {
    const { tx, $queryRaw } = txWith([{ status: 'OPEN', assignedToId: null }]);
    await expect(lockSupportRequest(tx, 'sr-1')).resolves.toEqual({
      status: 'OPEN',
      assignedToId: null,
    });
    const [strings, ...values] = $queryRaw.mock.calls[0] as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(strings.join('?')).toContain('FOR UPDATE');
    expect(values).toEqual(['sr-1']);
  });

  it('404s when no row matches', async () => {
    const { tx } = txWith([]);
    await expect(lockSupportRequest(tx, 'x')).rejects.toThrow(
      new NotFoundException(SUPPORT_NOT_FOUND),
    );
  });
});
