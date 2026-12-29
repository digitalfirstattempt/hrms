import {
  colorOf,
  logoBox,
  type InvoiceBranding,
} from '../agency-branding/invoice-branding.js';
import { indiaDay, sentenceDay } from '../common/date-only.js';
import {
  A4,
  fitText,
  formatInr,
  renderPdf,
  textWidth,
  wrapText,
  type PdfPage,
} from '../common/pdf.js';
import type { OfferLetterResponse } from './dto/offer-letter.response.js';

const LEFT = 56;
const RIGHT = A4.width - 56;
const TOP = A4.height - 64;
/** Where the text may not go below on a page (the footer sits under it). */
const BOTTOM = 80;
const BODY_SIZE = 11;
const LEADING = 16;
const LABEL_X = LEFT;
const VALUE_X = LEFT + 110;
const GRAY = 0.4;

/**
 * The offer letter as A4 (T-785, D-120): the agency's name (T-2508d), the date it was prepared and its version,
 * the joining date, designation and CTC as stored on the letter, then its text with the placeholders
 * already filled (`renderedBody`). A long text continues on the next page. Nothing is worked out here:
 * every value is what the version stored.
 */
export function offerLetterPdf(
  letter: OfferLetterResponse,
  agencyName: string,
  branding: InvoiceBranding | null = null,
): Buffer {
  const accent = colorOf(branding?.accentColor ?? null) ?? undefined;
  const pages: PdfPage[] = [];
  let page: PdfPage = { texts: [], lines: [] };
  let y = TOP;

  const text = (
    x: number,
    size: number,
    value: string,
    options: {
      bold?: boolean;
      gray?: number;
      right?: boolean;
      color?: [number, number, number];
    } = {},
  ) => {
    const at = options.right ? x - textWidth(value, size, options.bold) : x;
    page.texts.push({
      x: at,
      y,
      size,
      text: value,
      bold: options.bold,
      gray: options.gray,
      color: options.color,
    });
  };
  const rule = (at: number) =>
    page.lines.push({ x1: LEFT, y1: at, x2: RIGHT, y2: at });
  const startPage = () => {
    page = { texts: [], lines: [] };
    pages.push(page);
    y = TOP;
  };
  const preparedOn = sentenceDay(indiaDay(new Date(letter.createdAt)));

  startPage();
  if (branding?.logo) {
    const box = logoBox(branding.logo.width, branding.logo.height, 150, 48);
    y -= box.height - 12;
    (page.images ??= []).push({
      x: LEFT,
      y,
      width: box.width,
      height: box.height,
      data: branding.logo.data,
    });
    y -= 26;
  }
  text(LEFT, 18, agencyName, { bold: true, color: accent });
  text(RIGHT, 12, 'OFFER LETTER', { bold: true, right: true, color: accent });
  y -= 14;
  text(RIGHT, 9, `Version ${letter.version}`, { gray: GRAY, right: true });
  y -= 12;
  rule(y);
  y -= 26;

  text(LEFT, 10, `Date: ${preparedOn}`);
  y -= 30;

  const fact = (label: string, value: string) => {
    text(LABEL_X, 10, label, { gray: GRAY });
    text(VALUE_X, 10, fitText(value, 10, RIGHT - VALUE_X, true), {
      bold: true,
    });
    y -= 16;
  };
  fact('Candidate', letter.candidateName);
  fact('Designation', letter.designation);
  fact('Client', letter.clientName);
  fact('Joining date', sentenceDay(letter.joiningDate));
  fact('Annual CTC', formatInr(letter.annualCtcPaise));
  y -= 4;
  rule(y);
  y -= 28;

  for (const line of wrapText(letter.renderedBody, BODY_SIZE, RIGHT - LEFT)) {
    if (y < BOTTOM) {
      startPage();
      text(LEFT, 10, agencyName, { bold: true });
      text(RIGHT, 9, `Offer letter, ${letter.candidateName} (continued)`, {
        gray: GRAY,
        right: true,
      });
      y -= 30;
    }
    // A blank line between paragraphs is a smaller step than a printed one.
    if (line === '') {
      y -= LEADING / 2;
      continue;
    }
    text(LEFT, BODY_SIZE, line);
    y -= LEADING;
  }

  pages.forEach((p, i) => {
    page = p;
    y = 48;
    text(
      LEFT,
      8,
      fitText(
        `Prepared by ${letter.createdBy.name} on ${preparedOn} · ${agencyName}`,
        8,
        RIGHT - LEFT - 80,
      ),
      { gray: GRAY },
    );
    text(RIGHT, 8, `Page ${i + 1} of ${pages.length}`, {
      gray: GRAY,
      right: true,
    });
    if (branding?.footerNote) {
      y = 34;
      text(LEFT, 8, fitText(branding.footerNote, 8, RIGHT - LEFT), {
        gray: GRAY,
      });
    }
  });
  return renderPdf(pages);
}
