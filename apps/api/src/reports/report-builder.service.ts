import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BUILDER_COLUMNS,
  BUILDER_DATASET_LABEL,
  BUILDER_DATE_LABEL,
  BUILDER_EXPORT_EXTENSION,
  BUILDER_EXPORT_MAX_ROWS,
  BUILDER_FILTER,
  BUILDER_PDF_MAX_COLUMNS,
  type BuilderDataset,
  type BuilderExportFormat,
} from '@fa/shared';
import { indiaDay, sentenceDay } from '../common/date-only.js';
import { pageArgs } from '../common/pagination.query.js';
import { READ_TRANSACTION } from '../common/transaction-options.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { BuilderQuery, ExportBuilderQuery } from './dto/builder.query.js';
import type { BuilderResponse } from './dto/builder.response.js';
import type { ReportCell, ReportColumn } from './dto/report.response.js';
import {
  BUILDER_DATASET_DEFS,
  builderFilterValue,
  offeredColumns,
  type BuilderFilters,
  type BuilderRow,
} from './report-builder.js';
import { csvCell, csvField } from './report-csv.js';
import { reportPdf } from './report-pdf.js';
import { reportWindow, type Caller } from './report-metrics.js';
import { reportXlsx } from './report-xlsx.js';

export type BuilderFile = { fileName: string; bytes: Buffer };

/**
 * The custom report builder (T-797, D-131): a fixed dataset, the columns the caller's role may read,
 * and filters. The preview and the download run the same `where` (`report-builder.ts`), in one
 * repeatable-read transaction, so the file always holds exactly the preview's total.
 */
@Injectable()
export class ReportBuilderService {
  constructor(private readonly prisma: PrismaService) {}

  async preview(
    user: Caller,
    dataset: BuilderDataset,
    query: BuilderQuery,
    now = new Date(),
  ): Promise<BuilderResponse> {
    const columns = await this.columns(user, dataset, query.columns);
    const filters = this.filters(dataset, query, now);
    const def = BUILDER_DATASET_DEFS[dataset];
    const fee = columns.some((c) => c.key === 'jobFee');
    const today = indiaDay(now);
    const { total, rows } = await this.prisma.$transaction(
      async (db) => ({
        total: await def.count(db, user, filters, today),
        rows: await def.find(db, user, filters, pageArgs(query), today, fee),
      }),
      READ_TRANSACTION,
    );
    return {
      dataset,
      title: BUILDER_DATASET_LABEL[dataset],
      from: filters.from,
      to: filters.to,
      generatedAt: now.toISOString(),
      columns,
      items: rows.map((row) => ({ id: row.id, cells: cells(row, columns) })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  /**
   * Every row the filters match as Excel or PDF. At most `BUILDER_EXPORT_MAX_ROWS` rows: a bigger
   * match is refused with a sentence, never cut short, so the file always equals the preview total.
   */
  async export(
    user: Caller,
    dataset: BuilderDataset,
    query: ExportBuilderQuery,
    now = new Date(),
  ): Promise<BuilderFile> {
    const columns = await this.columns(user, dataset, query.columns);
    if (query.format === 'PDF' && columns.length > BUILDER_PDF_MAX_COLUMNS) {
      throw new BadRequestException(
        `A PDF holds at most ${BUILDER_PDF_MAX_COLUMNS} columns. Choose fewer columns or download Excel.`,
      );
    }
    const filters = this.filters(dataset, query, now);
    const def = BUILDER_DATASET_DEFS[dataset];
    const fee = columns.some((c) => c.key === 'jobFee');
    const today = indiaDay(now);
    const rows = await this.prisma.$transaction(async (db) => {
      const total = await def.count(db, user, filters, today);
      if (total > BUILDER_EXPORT_MAX_ROWS) {
        throw new BadRequestException(
          `This report has ${total} rows and a download holds at most ${BUILDER_EXPORT_MAX_ROWS}. Narrow the dates or filters, then download again.`,
        );
      }
      return def.find(
        db,
        user,
        filters,
        { skip: 0, take: BUILDER_EXPORT_MAX_ROWS },
        today,
        fee,
      );
    }, READ_TRANSACTION);
    const table = rows.map((row) => cells(row, columns));
    const title = BUILDER_DATASET_LABEL[dataset];
    return {
      fileName: `${title.toLowerCase()}-${filters.from}-to-${filters.to}.${BUILDER_EXPORT_EXTENSION[query.format]}`,
      bytes: this.render(query.format, {
        title,
        columns,
        table,
        detail: detailLine(dataset, filters, table.length, now),
      }),
    };
  }

  /**
   * Every matching row as CSV for a scheduled mail (T-2300), as `user`. Same row cap as a download: a bigger match is a
   * 400 sentence, never cut short. The CSV has the column labels and the rows, no totals row.
   */
  async csv(
    user: Caller,
    dataset: BuilderDataset,
    query: Pick<ExportBuilderQuery, 'columns' | 'from' | 'to' | 'q' | 'filter'>,
    now = new Date(),
  ): Promise<{ fileName: string; csv: string; rowCount: number }> {
    const columns = await this.columns(user, dataset, query.columns);
    const filters = this.filters(dataset, query, now);
    const def = BUILDER_DATASET_DEFS[dataset];
    const fee = columns.some((c) => c.key === 'jobFee');
    const today = indiaDay(now);
    const rows = await this.prisma.$transaction(async (db) => {
      const total = await def.count(db, user, filters, today);
      if (total > BUILDER_EXPORT_MAX_ROWS) {
        throw new BadRequestException(
          `This report has ${total} rows and a download holds at most ${BUILDER_EXPORT_MAX_ROWS}. Narrow the dates or filters, then download again.`,
        );
      }
      return def.find(
        db,
        user,
        filters,
        { skip: 0, take: BUILDER_EXPORT_MAX_ROWS },
        today,
        fee,
      );
    }, READ_TRANSACTION);
    const table = rows.map((row) => cells(row, columns));
    return {
      fileName: `${BUILDER_DATASET_LABEL[dataset].toLowerCase()}-${filters.from}-to-${filters.to}.csv`,
      csv: builderCsv(columns, table),
      rowCount: table.length,
    };
  }

  private render(
    format: BuilderExportFormat,
    file: {
      title: string;
      detail: string;
      columns: ReportColumn[];
      table: ReportCell[][];
    },
  ): Buffer {
    return format === 'XLSX'
      ? reportXlsx(file.title, file.columns, file.table)
      : reportPdf({
          title: file.title,
          detail: file.detail,
          columns: file.columns,
          rows: file.table,
        });
  }

  /**
   * The columns asked for, in the order asked. A key that is not in the dataset, or that the role
   * may not read, is a 400: the list offered to the caller is `builderColumnsFor`, and nothing
   * outside it is ever selected.
   */
  async columns(
    user: Caller,
    dataset: BuilderDataset,
    keys: string[],
  ): Promise<ReportColumn[]> {
    const offered = await offeredColumns(this.prisma, user, dataset);
    return keys.map((key) => {
      const column = offered.find((c) => c.key === key);
      if (column) {
        return { key: column.key, label: column.label, format: column.format };
      }
      const known = BUILDER_COLUMNS[dataset].some((c) => c.key === key);
      throw new BadRequestException(
        known
          ? 'You cannot use one of the columns you chose.'
          : 'One of the columns you chose is not in this dataset.',
      );
    });
  }

  private filters(
    dataset: BuilderDataset,
    query: Pick<BuilderQuery, 'from' | 'to' | 'q' | 'filter'>,
    now: Date,
  ): BuilderFilters {
    const { from, to } = reportWindow(query, now);
    return {
      from,
      to,
      q: query.q || undefined,
      filter: builderFilterValue(dataset, query.filter),
    };
  }
}

/** A builder CSV: the labels then every row (no totals row), CRLF line ends, UTF-8 byte-order mark, like `reportCsv`. */
function builderCsv(columns: ReportColumn[], table: ReportCell[][]): string {
  const lines = [
    columns.map((c) => csvField(c.label)),
    ...table.map((row) => row.map((cell, i) => csvCell(columns[i], cell))),
  ];
  return '﻿' + lines.map((l) => l.join(',')).join('\r\n') + '\r\n';
}

/** The row's values for the chosen columns, in column order. */
function cells(row: BuilderRow, columns: ReportColumn[]): ReportCell[] {
  return columns.map((c) => row.values[c.key] ?? null);
}

/** The line under a PDF's title: what the dates are, the filters in force, the row count and when it was made. */
function detailLine(
  dataset: BuilderDataset,
  f: BuilderFilters,
  rows: number,
  now: Date,
): string {
  const parts = [
    `${BUILDER_DATE_LABEL[dataset]}: ${sentenceDay(f.from)} to ${sentenceDay(f.to)}`,
  ];
  const filter = BUILDER_FILTER[dataset];
  if (f.filter && filter) {
    parts.push(`${filter.noun}: ${filter.label[f.filter]}`);
  }
  if (f.q) parts.push(`search: ${f.q}`);
  parts.push(
    `${rows} ${rows === 1 ? 'row' : 'rows'}`,
    `made ${sentenceDay(indiaDay(now))}`,
  );
  return parts.join(' - ');
}
