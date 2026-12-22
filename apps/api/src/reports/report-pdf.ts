import {
  A4,
  fitText,
  formatInr,
  renderPdf,
  textWidth,
  type PdfPage,
} from '../common/pdf.js';
import { sentenceDay } from '../common/date-only.js';
import type { ReportCell, ReportColumn } from './dto/report.response.js';
import { percentText } from './report-csv.js';

const MARGIN = 36;
const FONT = 7.5;
const ROW = 14;
const PAD = 4;
const TITLE_Y = A4.height - MARGIN - 12;
/** First row baseline: below the title block and the header row. */
const TABLE_TOP = A4.height - MARGIN - 52;
const FOOTER_Y = MARGIN - 14;
const ROWS_PER_PAGE = Math.floor((TABLE_TOP - MARGIN - ROW) / ROW);
/** Rows measured to size a column; the widest cell among them wins, the rest are cut with "...". */
const SAMPLE_ROWS = 200;

function isNumber(column: ReportColumn): boolean {
  return (
    column.format === 'COUNT' ||
    column.format === 'DAYS' ||
    column.format === 'PERCENT' ||
    column.format === 'BASIS_POINTS' ||
    column.format === 'MONEY'
  );
}

/** A cell as the PDF prints it: money as "INR 35,000.00", a percent with one decimal, a day as "9 Oct 2026", nothing as empty. */
function pdfCell(column: ReportColumn, cell: ReportCell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') {
    if (column.format === 'MONEY') return formatInr(cell);
    if (column.format === 'PERCENT') return `${cell.toFixed(1)}%`;
    if (column.format === 'BASIS_POINTS') return `${percentText(cell)}%`;
    return String(cell);
  }
  if (column.format === 'DATE') return sentenceDay(cell);
  return cell;
}

/**
 * Column widths in points: each column is as wide as its widest label or sampled cell, then all are
 * scaled so the table fills the page between the margins.
 */
function columnWidths(columns: ReportColumn[], texts: string[][]): number[] {
  const wanted = columns.map(
    (c, i) =>
      Math.max(
        textWidth(c.label, FONT, true),
        ...texts.slice(0, SAMPLE_ROWS).map((row) => textWidth(row[i], FONT)),
      ) +
      PAD * 2,
  );
  const sum = wanted.reduce((a, b) => a + b, 0);
  const room = A4.width - MARGIN * 2;
  return wanted.map((w) => (w * room) / sum);
}

/**
 * The PDF of one table (T-797): a title and a line of detail on every page, the column labels, the
 * rows in the cells' own order, and "Page n of m". A4 portrait, so the caller limits the columns.
 */
export function reportPdf(input: {
  title: string;
  detail: string;
  columns: ReportColumn[];
  rows: ReportCell[][];
}): Buffer {
  const { columns } = input;
  const texts = input.rows.map((row) =>
    row.map((cell, i) => pdfCell(columns[i], cell)),
  );
  const widths = columnWidths(columns, texts);
  const lefts = widths.reduce<number[]>(
    (acc, w, i) => [...acc, i === 0 ? MARGIN : acc[i - 1] + widths[i - 1]],
    [],
  );
  const chunks: string[][][] = [];
  for (let at = 0; at < texts.length; at += ROWS_PER_PAGE) {
    chunks.push(texts.slice(at, at + ROWS_PER_PAGE));
  }
  if (chunks.length === 0) chunks.push([]);

  /** One cell: left aligned, or ending at the column's right edge for numbers. */
  const place = (
    i: number,
    text: string,
    bold: boolean,
  ): { x: number; text: string } => {
    const fitted = fitText(text, FONT, widths[i] - PAD * 2, bold);
    const x = isNumber(columns[i])
      ? lefts[i] + widths[i] - PAD - textWidth(fitted, FONT, bold)
      : lefts[i] + PAD;
    return { x, text: fitted };
  };

  const pages = chunks.map((chunk, pageNo): PdfPage => {
    const page: PdfPage = { texts: [], lines: [] };
    page.texts.push(
      { x: MARGIN, y: TITLE_Y, size: 14, text: input.title, bold: true },
      {
        x: MARGIN,
        y: TITLE_Y - 14,
        size: 8,
        text: fitText(input.detail, 8, A4.width - MARGIN * 2),
        gray: 0.35,
      },
    );
    const headerY = TABLE_TOP;
    columns.forEach((c, i) => {
      page.texts.push({
        ...place(i, c.label, true),
        y: headerY,
        size: FONT,
        bold: true,
      });
    });
    page.lines.push({
      x1: MARGIN,
      y1: headerY - 4,
      x2: A4.width - MARGIN,
      y2: headerY - 4,
    });
    chunk.forEach((row, r) => {
      const y = headerY - ROW * (r + 1);
      row.forEach((text, i) => {
        page.texts.push({ ...place(i, text, false), y, size: FONT });
      });
    });
    page.texts.push({
      x: MARGIN,
      y: FOOTER_Y,
      size: 7,
      text: `Page ${pageNo + 1} of ${chunks.length}`,
      gray: 0.35,
    });
    return page;
  });
  return renderPdf(pages);
}
