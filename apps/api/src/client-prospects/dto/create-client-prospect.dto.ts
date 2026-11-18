import {
  CLIENT_PROSPECT_TEXT_MAX,
  CLIENT_SERVICE_TYPES,
  INQUIRY_SOURCES,
  PHONE_MESSAGE,
  PHONE_PATTERN,
  PROSPECT_PROPOSAL_DIRECTIONS,
  type ClientServiceType,
  type InquirySource,
  type ProspectProposalDirection,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { toPhone } from '../../candidates/phone.js';
import { OptionalDay } from '../../common/optional-day.js';
import { trim, trimOrNull } from '../../common/text.js';

/**
 * A new client prospect (T-1641, D-1641). The owner is the caller and the stage starts at New;
 * neither is sent. The stage moves through `POST /client-prospects/:id/stage`.
 */
export class CreateClientProspectDto {
  @ApiProperty({ example: 'Deepa Textiles Pvt Ltd' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the company name.' })
  @MaxLength(160)
  company: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Deepa' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'deepa@example.test',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  email?: string | null;

  /** An Indian mobile number; stored as its 10 digits (D-025). */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+91 98765 43210',
  })
  @Transform(({ value }: { value: unknown }) =>
    toPhone({ value: trimOrNull({ value }) }),
  )
  @IsOptional()
  @Matches(PHONE_PATTERN, { message: PHONE_MESSAGE })
  phone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'BFSI' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  industry?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Pune' })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(80)
  location?: string | null;

  @ApiProperty({ enum: INQUIRY_SOURCES })
  @IsIn(INQUIRY_SOURCES, { message: 'Choose where the prospect came from.' })
  source: InquirySource;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CLIENT_PROSPECT_TEXT_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CLIENT_PROSPECT_TEXT_MAX)
  notes?: string | null;

  /** Proposal fields (T-1693, D-2250, FLOW-008). What the prospect would hire for; the client's service type on convert. */
  @ApiPropertyOptional({ enum: CLIENT_SERVICE_TYPES, nullable: true })
  @IsOptional()
  @IsIn(CLIENT_SERVICE_TYPES, { message: 'Choose a valid client type.' })
  clientType?: ClientServiceType | null;

  /** The proposed payout as a percent of CTC in basis points (1200 = 12%). */
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    maximum: 10000,
  })
  @IsOptional()
  @IsInt({ message: 'Enter the proposed payout in basis points.' })
  @Min(0, { message: 'The proposed payout cannot be negative.' })
  @Max(10000, { message: 'The proposed payout cannot pass 100%.' })
  proposedPayoutBp?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: CLIENT_PROSPECT_TEXT_MAX,
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(CLIENT_PROSPECT_TEXT_MAX)
  replacementRemarks?: string | null;

  @ApiPropertyOptional({ enum: PROSPECT_PROPOSAL_DIRECTIONS, nullable: true })
  @IsOptional()
  @IsIn(PROSPECT_PROPOSAL_DIRECTIONS, {
    message: 'Choose who sent the proposal.',
  })
  proposalDirection?: ProspectProposalDirection | null;

  /** The next follow-up day, `YYYY-MM-DD` (India business date). */
  @OptionalDay('follow-up date', '2026-12-01')
  followUpDate?: string | null;
}
