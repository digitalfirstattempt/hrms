import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BUILDER_DATASET_LABEL,
  DATA_EXPORT_FIRST_DAY,
  DATA_EXPORT_MAX_ROWS,
  type BuilderDataset,
} from '@fa/shared';
import { inAgency } from '../common/agency.js';
import { fromDbDate, indiaDay, toDbDate } from '../common/date-only.js';
import { PaginationQuery, pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { csvCell, csvField } from '../reports/report-csv.js';
import {
  BUILDER_DATASET_DEFS,
  offeredColumns,
} from '../reports/report-builder.js';
import type { Caller } from '../reports/report-metrics.js';
import type {
  ReportCell,
  ReportColumn,
} from '../reports/dto/report.response.js';
import type { DataExportPage } from './dto/data-recovery.response.js';
import type { ExportQuery } from './dto/export.query.js';

const PAGE = 1000;

/** Lets Excel read UTF-8 names correctly. */
const BOM = '\uFEFF';

/** The labels, then every row; CRLF line ends, UTF-8 with a byte-order mark, the same cell rules as the report CSV. */
function csvFile(columns: ReportColumn[], rows: ReportCell[][]): string {
  const lines = [
    columns.map((c) => csvField(c.label)).join(','),
    ...rows.map((row) =>
      row.map((cell, i) => csvCell(columns[i], cell)).join(','),
    ),
  ];
  return BOM + lines.join('\r\n') + '\r\n';
}

/**
 * The Owner's bulk export (T-868, F-135, D-264): every row of one report-builder dataset in a window of days as one CSV,
 * with every column the Owner may read. It reuses the builder's own queries, so data scope, the live rule and the row
 * values are the ones the Reports page shows. The rows are read page by page (1000 at a time) in one repeatable-read
 * transaction, and the audit row is written in that same transaction, so an export that is delivered is always recorded.
 */
@Injectable()
export class DataExportsService {
  constructor(private readonly prisma: PrismaService) {}

  async export(
    user: Caller,
    dataset: BuilderDataset,
    query: ExportQuery,
    now = new Date(),
  ): Promise<{ fileName: string; csv: string }> {
    const today = indiaDay(now);
    const range = {
      from: query.from ?? DATA_EXPORT_FIRST_DAY,
      to: query.to ?? today,
    };
    if (range.from > range.to) {
      throw new BadRequestException(
        'The from date must be on or before the to date.',
      );
    }
    const offered = await offeredColumns(this.prisma, user, dataset);
    const columns = offered.map((c) => ({
      key: c.key,
      label: c.label,
      format: c.format,
    }));
    const fee = columns.some((c) => c.key === 'jobFee');
    const def = BUILDER_DATASET_DEFS[dataset];
    const filters = { ...range };

    const table = await this.prisma.$transaction(
      async (db) => {
        const total = await def.count(db, user, filters, today);
        if (total > DATA_EXPORT_MAX_ROWS) {
          throw new BadRequestException(
            `This export has ${total} rows and a file holds at most ${DATA_EXPORT_MAX_ROWS}. Choose fewer days, then export again.`,
          );
        }
        const rows: ReportCell[][] = [];
        for (let skip = 0; skip < total; skip += PAGE) {
          const page = await def.find(
            db,
            user,
            filters,
            { skip, take: PAGE },
            today,
            fee,
          );
          for (const row of page) {
            rows.push(columns.map((c) => row.values[c.key] ?? null));
          }
        }
        await db.dataExportEvent.create({
          data: {
            dataset,
            fromDay: toDbDate(range.from),
            toDay: toDbDate(range.to),
            rowCount: rows.length,
            createdById: user.id,
          },
        });
        return rows;
      },
      { ...READ_TRANSACTION, timeout: 300_000 },
    );

    const title = BUILDER_DATASET_LABEL[dataset].toLowerCase();
    return {
      fileName: `${title}-${range.from}-to-${range.to}.csv`,
      csv: csvFile(columns, table),
    };
  }

  async history(
    user: Pick<Caller, 'agencyId'>,
    query: PaginationQuery,
  ): Promise<DataExportPage> {
    // Each agency sees its own exports only (T-1500, D-780): the person who made one names the agency.
    const where = { createdBy: inAgency(user) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.dataExportEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: {
          id: true,
          dataset: true,
          fromDay: true,
          toDay: true,
          rowCount: true,
          createdAt: true,
          createdBy: { select: { name: true } },
        },
        ...pageArgs(query),
      }),
      this.prisma.dataExportEvent.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        dataset: r.dataset as BuilderDataset,
        from: fromDbDate(r.fromDay),
        to: fromDbDate(r.toDay),
        rowCount: r.rowCount,
        byName: r.createdBy.name,
        createdAt: r.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}
