import {
  CLIENT_TRACKER_COLUMN_LABEL,
  CLIENT_TRACKER_EXPORT_MAX_ROWS,
  clientTrackerColumns,
  type ClientTrackerColumn,
  type Role,
} from '@fa/shared';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientTrackerExportService } from './client-tracker-export.service.js';
import { clientTrackerOrderBy, clientTrackerWhere } from './client-tracker.js';
import type { ExportClientTrackerQuery } from './dto/client-tracker.query.js';
import { TRACKER_SELECT } from './submissions.service.js';

const AGENCY = '00000000-0000-4000-8000-000000000001';
const ME = '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e';
const CLIENT = '0b2e7d1a-3c4f-4a5b-8c6d-7e8f9a0b1c2d';
// 01:30 on 24 Dec in India, still the 23rd in UTC.
const NOW = new Date('2026-12-23T20:00:00Z');
const as = (role: Role) => ({ id: ME, role, agencyId: AGENCY }) as SessionUser;

const candidate = {
  id: 'c1',
  code: 7,
  name: 'Deepa',
  phone: '9876543210',
  email: 'deepa@example.com',
  education: 'B.Com, LLB',
  experienceMonths: 30,
  dateOfBirth: new Date('2000-03-31T00:00:00Z'),
  vendor: { id: 'v1', name: 'Deepa Staffing' } as { name: string } | null,
};
const row = (extra: Record<string, unknown> = {}) => ({
  id: 's1',
  stage: 'INTERVIEW_SCHEDULED',
  status: null,
  postInterviewStatus: 'SHORTLISTED',
  createdAt: new Date('2026-12-01T05:00:00Z'),
  clientFormFilledAt: new Date('2026-12-04T19:00:00Z'),
  clientFieldAnswers: [
    { fieldId: 'f2', label: 'Joining', type: 'DATE', value: '2027-01-05' },
    { fieldId: 'old', label: 'Shift', type: 'TEXT', value: 'Night' },
  ],
  candidate,
  requirement: {
    id: 'r1',
    code: 12,
    title: 'Telecaller',
    client: { id: CLIENT, name: 'Deepa Textiles' },
  },
  owner: { id: ME, name: 'Deepa Rao' },
  interviews: [
    {
      scheduledAt: new Date('2026-12-28T04:30:00Z'),
      timeSet: true,
      status: 'SCHEDULED',
    },
  ],
  ...extra,
});
const fields = [
  { id: 'f1', label: 'Reference by' },
  { id: 'f2', label: 'Joining date' },
];

function setup(rows: unknown[] = [row()], total = rows.length) {
  const db = {
    submission: {
      count: vi.fn().mockResolvedValue(total),
      findMany: vi.fn().mockResolvedValue(rows),
    },
    clientCustomField: { findMany: vi.fn().mockResolvedValue(fields) },
    pipelineStageRule: {
      findMany: vi.fn().mockResolvedValue([
        {
          stage: 'INTERVIEW_SCHEDULED',
          label: 'Round booked',
          enabled: true,
          allowedFrom: [],
          requiredChecks: [],
        },
      ]),
    },
    sensitiveRead: { create: vi.fn().mockResolvedValue({}) },
  };
  const $transaction = vi.fn((run: (tx: typeof db) => Promise<unknown>) =>
    run(db),
  );
  const service = new ClientTrackerExportService({
    $transaction,
  } as unknown as PrismaService);
  const run = async (
    query: Partial<ExportClientTrackerQuery> = {},
    role: Role = 'MANAGER',
  ) => {
    const file = await service.export(
      as(role),
      { sort: '-createdAt', ...query },
      NOW,
    );
    expect(file.csv.startsWith('\uFEFF')).toBe(true);
    expect(file.csv.endsWith('\r\n')).toBe(true);
    return { ...file, lines: file.csv.slice(1, -2).split('\r\n') };
  };
  return { db, run, $transaction };
}

const labels = (clientChosen: boolean) =>
  clientTrackerColumns(clientChosen).map((k) => CLIENT_TRACKER_COLUMN_LABEL[k]);

/** One fixed cell of a one-row file with no commas in it. */
async function cell(key: ClientTrackerColumn, extra: Record<string, unknown>) {
  const plain = { ...candidate, education: 'LLB' };
  const { run } = setup([row({ candidate: plain, ...extra })]);
  const { lines } = await run();
  return lines[1].split(',')[clientTrackerColumns(false).indexOf(key)];
}

describe('ClientTrackerExportService (T-2512)', () => {
  it('writes the page’s columns in order, India days and times, the agency’s stage name', async () => {
    const { run } = setup();
    const { fileName, lines } = await run();
    expect(fileName).toBe('client-tracker-2026-12-24.csv');
    expect(lines).toEqual([
      labels(false).join(','),
      '2026-12-05 00:30,Filled,2026-12-01 10:30,Deepa,9876543210,deepa@example.com,"B.Com, LLB",2.5 yrs,2000-03-31,Deepa Textiles,Telecaller (REQ-0012),Deepa Rao,Deepa Staffing,Round booked,Shortlisted,2026-12-28 10:00 · Upcoming',
    ]);
  });

  it('adds the client’s own questions with a client: live ones, then removed ones', async () => {
    const { db, run } = setup();
    const { lines } = await run({ clientId: CLIENT });
    expect(lines[0]).toBe(
      [...labels(true), 'Reference by', 'Joining date', 'Shift (removed)'].join(
        ',',
      ),
    );
    expect(lines[1].endsWith(',,2027-01-05,Night')).toBe(true);
    expect(db.clientCustomField.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          clientId: CLIENT,
          client: { agencyId: AGENCY },
          archivedAt: null,
        },
      }),
    );
  });

  it('reads no form fields without a client', async () => {
    const { db, run } = setup();
    await run();
    expect(db.clientCustomField.findMany).not.toHaveBeenCalled();
  });

  it.each<Role>(['BOSS', 'MANAGER', 'TL', 'RECRUITER', 'ACCOUNTS'])(
    'reads the page’s own where and order in the %s scope, in one snapshot',
    async (role) => {
      const query = {
        sort: '-interview' as const,
        q: 'deepa',
        vendorId: CLIENT,
        dobFrom: '2000-01-01',
      };
      const { db, run, $transaction } = setup();
      await run(query, role);
      const where = clientTrackerWhere(as(role), query);
      expect(db.submission.count).toHaveBeenCalledExactlyOnceWith({ where });
      expect(db.submission.findMany).toHaveBeenCalledExactlyOnceWith({
        where,
        select: TRACKER_SELECT,
        orderBy: clientTrackerOrderBy('-interview'),
        take: CLIENT_TRACKER_EXPORT_MAX_ROWS,
      });
      expect($transaction.mock.calls[0]).toContain(READ_TRANSACTION);
    },
  );

  it('records the export once, with its rows and filters', async () => {
    const { db, run } = setup([row(), row({ id: 's2' })]);
    await run({ q: 'deepa' });
    expect(db.sensitiveRead.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        kind: 'CLIENT_TRACKER_EXPORT',
        actorId: ME,
        rowCount: 2,
        filters: { q: 'deepa', sort: '-createdAt' },
      },
    });
  });

  it('answers only the header when nothing matches, and still records it', async () => {
    const { db, run } = setup([]);
    const { lines } = await run({ clientId: CLIENT });
    expect(lines).toEqual([labels(true).join(',')]);
    // No row of the client in scope: its form is not described.
    expect(db.clientCustomField.findMany).not.toHaveBeenCalled();
    expect(db.sensitiveRead.create).toHaveBeenCalledTimes(1);
  });

  it('holds exactly the cap, and refuses one row more without reading or recording', async () => {
    const full = setup([row()], CLIENT_TRACKER_EXPORT_MAX_ROWS);
    await expect(full.run()).resolves.toBeDefined();
    const over = setup([row()], CLIENT_TRACKER_EXPORT_MAX_ROWS + 1);
    await expect(over.run()).rejects.toMatchObject({
      status: 400,
      message:
        'This export has 5001 rows and a file holds at most 5000. Choose a client, a position or fewer days, then export again.',
    });
    expect(over.db.submission.findMany).not.toHaveBeenCalled();
    expect(over.db.sensitiveRead.create).not.toHaveBeenCalled();
  });

  it('never lets a name or a stored answer run as a formula', async () => {
    const { run } = setup([
      row({
        candidate: { ...candidate, name: '=1+1' },
        clientFieldAnswers: [
          { fieldId: 'f1', label: 'Reference by', type: 'TEXT', value: '@x' },
          { fieldId: 'gone', label: '+Shift', type: 'TEXT', value: '-2' },
        ],
      }),
    ]);
    const { lines } = await run({ clientId: CLIENT });
    expect(lines[0]).toContain(",'+Shift (removed)");
    expect(lines[1]).toContain(",'=1+1,");
    expect(lines[1].endsWith(",'@x,,'-2")).toBe(true);
  });

  it.each<[string, ClientTrackerColumn, Record<string, unknown>, string]>([
    [
      'a form with no time',
      'clientFormFilledAt',
      { clientFormFilledAt: null },
      'Time not recorded',
    ],
    [
      'no form',
      'clientFormFilledAt',
      { clientFieldAnswers: null, clientFormFilledAt: null },
      '',
    ],
    [
      'no form',
      'clientForm',
      { clientFieldAnswers: null, clientFormFilledAt: null },
      'Not filled',
    ],
    ['no outcome', 'outcome', { postInterviewStatus: null }, ''],
    [
      'an overtaken rejection',
      'outcome',
      { stage: 'JOINED', postInterviewStatus: 'REJECTED' },
      '',
    ],
    [
      'not interested',
      'stage',
      { stage: 'DROPPED', status: 'NOT_INTERESTED' },
      'Not interested',
    ],
    ['no interview', 'interview', { interviews: [] }, ''],
    [
      'a past interview',
      'interview',
      {
        interviews: [
          {
            scheduledAt: new Date('2026-12-01T19:00:00Z'),
            timeSet: true,
            status: 'COMPLETED',
          },
        ],
      },
      '2026-12-02 00:30 · Past',
    ],
    [
      'a day-only interview',
      'interview',
      {
        interviews: [
          {
            scheduledAt: new Date('2026-12-27T18:30:00Z'),
            timeSet: false,
            status: 'SCHEDULED',
          },
        ],
      },
      '2026-12-28 (time not set) · Upcoming',
    ],
    [
      'no vendor',
      'vendor',
      { candidate: { ...candidate, education: 'LLB', vendor: null } },
      '',
    ],
    [
      'no birth date',
      'dob',
      { candidate: { ...candidate, education: 'LLB', dateOfBirth: null } },
      '',
    ],
  ])('%s: the %s cell', async (_label, key, extra, text) => {
    expect(await cell(key, extra)).toBe(text);
  });
});
