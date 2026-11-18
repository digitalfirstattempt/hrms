import {
  MAX_VENDOR_DRAFT_TEXT,
  VENDOR_DRAFT_STATES,
  VENDOR_EDIT_STATUSES,
  VENDOR_MAX_WORKING_LOCATIONS,
  VENDOR_PAYOUT_KINDS,
  VENDOR_SPECIALTIES,
  VENDOR_TYPES,
  type VendorDraftState,
  type VendorEditStatus,
  type VendorPayoutKind,
  type VendorSpecialty,
  type VendorType,
} from '@fa/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** A wizard text input exactly as typed: not trimmed to a vendor field, not checked as a phone or GSTIN (that is the submit's job). */
const text = (example: string) =>
  ApiPropertyOptional({ example, maxLength: MAX_VENDOR_DRAFT_TEXT });
const textRules = [
  IsOptional(),
  IsString({ message: 'Enter text.' }),
  MaxLength(MAX_VENDOR_DRAFT_TEXT, {
    message: `At most ${MAX_VENDOR_DRAFT_TEXT} characters.`,
  }),
];
/** Applies the shared rules to one text property. */
function Text(example: string): PropertyDecorator {
  return (target, key) => {
    for (const decorator of [text(example), ...textRules]) {
      decorator(target, key);
    }
  };
}

/** One working city and state row as typed (T-1960); the state is checked against the list only on submit. */
export class VendorDraftLocation {
  @Text('Pune') city?: string;
  @Text('Maharashtra') state?: string;
}

/**
 * What the add-vendor wizard holds (T-875, D-384): the raw text of each input by name, and the choices. Every
 * key is optional and unknown keys are refused (the global pipe forbids them), so nothing else is stored.
 */
export class VendorDraftData {
  @ApiPropertyOptional({ enum: VENDOR_TYPES })
  @IsOptional()
  @IsIn(VENDOR_TYPES, { message: 'Choose freelancer or staffing agency.' })
  vendorType?: VendorType;

  @ApiPropertyOptional({ enum: VENDOR_EDIT_STATUSES })
  @IsOptional()
  @IsIn(VENDOR_EDIT_STATUSES, {
    message: 'Choose active, on hold or inactive.',
  })
  status?: VendorEditStatus;

  @ApiPropertyOptional({ enum: VENDOR_PAYOUT_KINDS, nullable: true })
  @IsOptional()
  @IsIn(VENDOR_PAYOUT_KINDS, { message: 'Choose a payout kind.' })
  payoutKind?: VendorPayoutKind | null;

  @ApiPropertyOptional({ enum: VENDOR_SPECIALTIES, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Choose the specialties from the list.' })
  @ArrayMaxSize(VENDOR_SPECIALTIES.length)
  @IsIn(VENDOR_SPECIALTIES, {
    each: true,
    message: 'Choose BFSI, BPO, IT or Sales.',
  })
  specialties?: VendorSpecialty[];

  @Text('Deepa Staffing Services') name?: string;
  @Text('Pune') city?: string;
  @Text('Deepa') contactName?: string;
  @Text('+91 98765 43210') contactPhone?: string;
  @Text('contact@agency.example') contactEmail?: string;
  @Text('27AAPFU0939F1ZV') gstin?: string;
  @Text('Pune, Mumbai') preferredCities?: string;
  @Text('40') sourcingCapacity?: string;
  @Text('5') maxActiveJobs?: string;
  @Text('10') maxOpenPerJob?: string;
  @Text('8.33') payoutPercent?: string;
  @Text('50000') payoutFlat?: string;
  @Text('30') payoutDays?: string;
  @Text('Paid monthly') payoutTerms?: string;
  @Text('90') replacementDays?: string;
  @Text('+91 98765 43211') alternatePhone?: string;
  @Text('12 MG Road, Pune') registeredAddress?: string;
  @Text('Maharashtra') baseState?: string;
  @Text('411001') basePin?: string;

  /** The working city and state pairs as picked, rows with nothing typed left out (T-1960). */
  @ApiPropertyOptional({ type: () => VendorDraftLocation, isArray: true })
  @IsOptional()
  @IsArray({ message: 'Send the working cities as a list.' })
  @ArrayMaxSize(VENDOR_MAX_WORKING_LOCATIONS, {
    message: `At most ${VENDOR_MAX_WORKING_LOCATIONS} working cities.`,
  })
  @Type(() => VendorDraftLocation)
  @ValidateNested({ each: true })
  workingLocations?: VendorDraftLocation[];
}

export class SaveVendorDraftDto {
  @ApiProperty({ type: VendorDraftData })
  @Type(() => VendorDraftData)
  @ValidateNested()
  data: VendorDraftData;

  @ApiProperty({
    minimum: 0,
    maximum: 3,
    description: 'The wizard step the person is on, 0-based.',
  })
  @IsInt({ message: 'The step must be a whole number.' })
  @Min(0)
  @Max(3)
  step: number;
}

export class ResumeVendorDraftDto {
  @ApiProperty({ description: 'The token from the resume link.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  token: string;
}

export class ListVendorDraftsQuery extends PaginationQuery {
  @ApiPropertyOptional({
    enum: VENDOR_DRAFT_STATES,
    description: 'Default OPEN.',
  })
  @IsOptional()
  @IsIn(VENDOR_DRAFT_STATES, { message: 'Choose a valid draft state.' })
  state?: VendorDraftState;
}
