import {
  INVOICE_KINDS,
  INVOICE_STANDINGS,
  type InvoiceKind,
  type InvoiceStanding,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trimOrNull } from '../../common/text.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SITE_FILTER_MAX = 120;

/**
 * `q` matches the client's name, the statutory number (`FA/26-27/0001`, `26-27`, `0001`), the internal
 * code (`INV-0001`, `1`), a billed candidate or job, or a staffing invoice's site or cost centre. `from`
 * and `to` bound the invoice date, both inclusive. Newest invoice first. Void invoices are
 * listed (they show as Void); filter them out with `standing`.
 */
export class ListInvoicesQuery extends PaginationQuery {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose a valid client.' })
  clientId?: string;

  /** `STAFFING` keeps the monthly payroll staffing invoices (D-348), `PLACEMENT` the others. */
  @ApiPropertyOptional({ enum: INVOICE_KINDS })
  @IsOptional()
  @IsIn(INVOICE_KINDS, { message: 'Choose a valid invoice kind.' })
  kind?: InvoiceKind;

  @ApiPropertyOptional({ enum: INVOICE_STANDINGS })
  @IsOptional()
  @IsIn(INVOICE_STANDINGS, { message: 'Choose a valid standing.' })
  standing?: InvoiceStanding;

  /** `true` keeps only issued invoices that still owe money (what a payment can be recorded against). */
  @ApiPropertyOptional({ type: Boolean })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'outstanding must be true or false.' })
  outstanding?: boolean;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the from date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real from date.' })
  from?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @Matches(DATE, { message: 'Enter the to date as YYYY-MM-DD.' })
  @IsISO8601({ strict: true }, { message: 'Enter a real to date.' })
  to?: string;

  /** A staffing invoice's site, as the client's deployments write it; two spellings of one site match (`siteKeyOf`, T-1272). */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the site.' })
  @MaxLength(SITE_FILTER_MAX, {
    message: `Keep the site to ${SITE_FILTER_MAX} characters.`,
  })
  site?: string;

  /** A staffing invoice's cost centre, matched whole and ignoring case (T-1272, D-630). */
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimOrNull)
  @IsString({ message: 'Enter the cost centre.' })
  @MaxLength(SITE_FILTER_MAX, {
    message: `Keep the cost centre to ${SITE_FILTER_MAX} characters.`,
  })
  costCentre?: string;
}
