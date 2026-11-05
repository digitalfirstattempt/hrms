import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { StreamableFile } from '@nestjs/common';
import type { SessionUser } from '../auth/dto/session-user.response.js';
import { ReportsController } from './reports.controller.js';
import type { ExportReportQuery, ReportQuery } from './dto/report.query.js';
import type { ReportsService } from './reports.service.js';

const manager: SessionUser = {
  id: '6f1c2a4e-0b7d-4c1e-9a55-2d3f4b5c6d7e',
  name: 'Deepa',
  email: 'deepa@example.com',
  role: 'MANAGER',
  reportsToId: null,
};

/** The pipe Nest runs on `:kind`, read back from the route metadata the decorator stored. */
function kindPipe(): { transform(value: unknown, meta: object): unknown } {
  const args = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    ReportsController,
    'list',
  ) as Record<
    string,
    {
      data?: string;
      pipes: { transform(value: unknown, meta: object): unknown }[];
    }
  >;
  const entry = Object.values(args).find((a) => a.data === 'kind');
  if (!entry) throw new Error('no kind pipe');
  return entry.pipes[0];
}

describe('ReportsController', () => {
  let service: Record<string, ReturnType<typeof vi.fn>>;
  let controller: ReportsController;

  beforeEach(() => {
    service = {
      list: vi.fn().mockResolvedValue({ kind: 'RECRUITER', rows: [] }),
      export: vi
        .fn()
        .mockResolvedValue({ csv: 'a,b\n1,2\n', fileName: 'pipeline.csv' }),
    };
    controller = new ReportsController(service as unknown as ReportsService);
  });

  it('list passes the session user, the parsed kind and the query to the service', async () => {
    const query = { from: '2026-10-01', to: '2026-10-31' } as ReportQuery;
    const result = await controller.list(manager, 'RECRUITER' as never, query);
    expect(service.list).toHaveBeenCalledWith(manager, 'RECRUITER', query);
    expect(result).toEqual({ kind: 'RECRUITER', rows: [] });
  });

  it('the :kind pipe accepts a known report and answers 404 for an unknown one', async () => {
    const pipe = kindPipe();
    const meta = { type: 'param', data: 'kind', metatype: String };
    await expect(pipe.transform('RECRUITER', meta)).resolves.toBe('RECRUITER');
    await expect(pipe.transform('NOPE', meta)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('export streams the CSV as an attachment with the service file name', async () => {
    const query = { from: '2026-10-01' } as ExportReportQuery;
    const file = await controller.export(manager, 'RECRUITER' as never, query);

    expect(service.export).toHaveBeenCalledWith(manager, 'RECRUITER', query);
    expect(file).toBeInstanceOf(StreamableFile);
    const bytes = Buffer.from('a,b\n1,2\n', 'utf8');
    expect(file.getHeaders()).toEqual({
      type: 'text/csv; charset=utf-8',
      length: bytes.length,
      disposition:
        'attachment; filename="pipeline.csv"; filename*=UTF-8\'\'pipeline.csv',
    });
  });

  it('export propagates a rejected export (too many rows or a bad date)', async () => {
    service.export.mockRejectedValue(new Error('too many rows'));
    await expect(
      controller.export(manager, 'RECRUITER' as never, {} as ExportReportQuery),
    ).rejects.toThrow('too many rows');
  });
});
