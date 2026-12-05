import {
  COST_CENTRE_MAX,
  GSTIN_MESSAGE,
  GSTIN_PATTERN,
  MAX_BILLING_SITES,
  MONTH_PATTERN,
  SITE_ADDRESS_MAX,
  SITE_BILLING_MODES,
  SITE_NAME_MAX,
  SITE_TAX_TREATMENTS,
  type SiteBillingMode,
  type SiteTaxTreatment,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { trim, trimOrNull } from '../../common/text.js';

/** What an invoice for one site carries (T-910, D-405, D-407). A field left out or null means "as the client's". */
export class BillingSiteDto {
  @ApiProperty({
    maxLength: SITE_NAME_MAX,
    description:
      'The site as written on the deployments. Spelling in capitals or with extra spaces is the same site.',
  })
  @Transform(trim)
  @IsString({ message: 'Enter the site name.' })
  @IsNotEmpty({ message: 'Enter the site name.' })
  @MaxLength(SITE_NAME_MAX, {
    message: `Keep the site name to ${SITE_NAME_MAX} characters.`,
  })
  site: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: COST_CENTRE_MAX,
    description: 'Printed on the site’s invoice.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(COST_CENTRE_MAX, {
    message: `Keep the cost centre to ${COST_CENTRE_MAX} characters.`,
  })
  costCentre?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '29AAPFU0939F1ZR',
    description:
      'The site’s own GSTIN when it is registered in another state: it sets the place of supply and CGST + SGST or IGST. Empty = the client’s.',
  })
  @Transform(({ value }: { value: unknown }) => {
    const text = trimOrNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsOptional()
  // Shape only here: the whole list is re-sent on every save, so the state code and check character are checked in
  // `ClientSiteBillingService.set` for a new or changed site GSTIN only, and a stored one keeps saving (T-2441).
  @Matches(GSTIN_PATTERN, { message: GSTIN_MESSAGE })
  gstin?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: SITE_ADDRESS_MAX,
    description:
      'The billing address of that registration. Empty = the client’s.',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(SITE_ADDRESS_MAX, {
    message: `Keep the address to ${SITE_ADDRESS_MAX} characters.`,
  })
  address?: string | null;

  @ApiPropertyOptional({
    enum: SITE_TAX_TREATMENTS,
    description:
      'How the site’s invoice is taxed (D-1115). Anything but STANDARD charges no GST and prints the reason. Left out = STANDARD.',
  })
  @IsOptional()
  @IsIn(SITE_TAX_TREATMENTS, {
    message: 'Choose how this site’s invoice is taxed.',
  })
  taxTreatment?: SiteTaxTreatment;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: 2147483647,
    description:
      'The site’s own monthly fee per head in paise (T-2074), for a per-head client. It replaces the contract price for this site on staffing invoices. Empty = the contract’s.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the site rate in whole paise.' })
  @Min(1, { message: 'Set a site rate above zero.' })
  @Max(2147483647, { message: 'That site rate is too large.' })
  ratePaise?: number | null;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: 10000,
    description:
      'The site’s own markup or margin in basis points (T-2074), for a markup or cost-plus client. Empty = the contract’s.',
  })
  @IsOptional()
  @IsInt({ message: 'Enter the site percentage in basis points.' })
  @Min(1, { message: 'Set a site percentage between 0.01% and 100%.' })
  @Max(10000, { message: 'Set a site percentage between 0.01% and 100%.' })
  rateBasisPoints?: number | null;

  @ApiPropertyOptional({
    type: String,
    example: '2026-10',
    description:
      'The month the site rate applies from (T-2111, D-2381), YYYY-MM. Left out = the start the saved rate already has (none = every month). Given with a changed rate, the old rate is kept for the months before it; it must be after every earlier rate’s month.',
  })
  @IsOptional()
  @Matches(MONTH_PATTERN, {
    message: 'Enter the month the site rate starts as YYYY-MM.',
  })
  rateFrom?: string;
}

/** `PUT /clients/:clientId/site-billing`: the whole setting. Sites not listed are removed. */
export class SetSiteBillingDto {
  @ApiProperty({ enum: SITE_BILLING_MODES })
  @IsIn(SITE_BILLING_MODES, {
    message: 'Choose one invoice for every site, or one per site.',
  })
  mode: SiteBillingMode;

  @ApiProperty({ type: [BillingSiteDto], maxItems: MAX_BILLING_SITES })
  @IsArray({ message: 'Sites must be a list.' })
  @ArrayMaxSize(MAX_BILLING_SITES, {
    message: `Add details for at most ${MAX_BILLING_SITES} sites.`,
  })
  @ValidateNested({ each: true })
  @Type(() => BillingSiteDto)
  sites: BillingSiteDto[];
}
