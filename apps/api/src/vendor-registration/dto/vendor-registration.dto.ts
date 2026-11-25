import {
  INDIAN_STATE_NAMES,
  PIN_MESSAGE,
  PIN_PATTERN,
  VENDOR_REGISTRATION_LINK_MAX_DAYS,
  VENDOR_REGISTRATION_LINK_STATES,
  type VendorRegistrationLinkState,
} from '@fa/shared';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  PickType,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { toEmailOrNull } from '../../candidates/dto/create-candidate.dto.js';
import { PaginationQuery } from '../../common/pagination.query.js';
import { trim, trimOrNull } from '../../common/text.js';
import { validationException } from '../../common/validation-errors.js';
import {
  CreateVendorDto,
  toState,
} from '../../vendors/dto/create-vendor.dto.js';
import {
  ResumeVendorDraftDto,
  VendorDraftData,
} from '../../vendors/dto/vendor-draft.dto.js';
import { PortalUpdateIdentityDto } from '../../vendors/dto/vendor-identity.dto.js';

export class CreateVendorRegistrationLinkDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Who or what the link is for, shown to staff only.',
    example: 'Deepa Staffing, Pune drive',
  })
  @Transform(trimOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(160)
  label?: string | null;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: VENDOR_REGISTRATION_LINK_MAX_DAYS,
    description: 'Days the link stays open. Default 30.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Days must be a whole number.' })
  @Min(1, { message: 'The link must stay open at least 1 day.' })
  @Max(VENDOR_REGISTRATION_LINK_MAX_DAYS, {
    message: `The link can stay open at most ${VENDOR_REGISTRATION_LINK_MAX_DAYS} days.`,
  })
  days?: number;

  /** The Owner may name a Manager (or leave it out to manage the vendors themselves); a Manager may not name anyone else. */
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('all', { message: 'Choose the manager for these vendors.' })
  ownerId?: string;
}

export class ListVendorRegistrationLinksQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: VENDOR_REGISTRATION_LINK_STATES })
  @IsOptional()
  @IsIn(VENDOR_REGISTRATION_LINK_STATES, {
    message: 'Choose a valid link state.',
  })
  state?: VendorRegistrationLinkState;
}

/**
 * What a vendor sends through a registration link (T-1905, D-1930). The commercial terms, caps, status and
 * manager are staff's to set: none of them is accepted here (an unknown field is refused by the global pipe).
 * The identity, tax and bank numbers of its type (T-2340, D-22340, `registrationIdentityFor`) are optional here, needed
 * before Submit for approval, checked against the type by the service and written encrypted by `VendorIdentityService`.
 */
export class RegisterVendorDto extends IntersectionType(
  PickType(CreateVendorDto, [
    'vendorType',
    'name',
    'city',
    'contactName',
    'contactPhone',
    'alternatePhone',
    'gstin',
    'workingLocations',
  ] as const),
  PortalUpdateIdentityDto,
) {
  /** Required here, optional for staff. */
  @ApiProperty({ example: 'contact@agency.example' })
  @Transform(toEmailOrNull)
  @IsNotEmpty({ message: 'Enter your email address.' })
  @IsEmail({}, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  contactEmail: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the registered address.' })
  @MaxLength(400, { message: 'The address must be 400 characters or fewer.' })
  registeredAddress: string;

  @ApiProperty({ enum: INDIAN_STATE_NAMES })
  @Transform(toState)
  @IsIn(INDIAN_STATE_NAMES, { message: 'Choose a state from the list.' })
  baseState: string;

  @ApiProperty({ example: '411001' })
  @Transform(trim)
  @Matches(PIN_PATTERN, { message: PIN_MESSAGE })
  basePin: string;

  /**
   * The agreement version the vendor read and ticked on the form (T-1702, D-2201, Excel Vendor Agreement steps 4, 5).
   * It must be the version in force when the vendor is written, else 409 `VENDOR_AGREEMENT_CHANGED`.
   */
  @ApiProperty({ example: 1 })
  @IsInt({ message: 'Read the vendor agreement and tick that you agree.' })
  @Min(1, { message: 'Read the vendor agreement and tick that you agree.' })
  acceptedAgreementVersion: number;

  /**
   * The token of the vendor's saved form on this link or page (T-2150, D-2430; T-2150a, D-22150a), so the registration
   * also ends the draft. A draft that has ended or expired since, or one saved elsewhere, is left alone; the
   * registration still goes through.
   */
  @ApiPropertyOptional({ description: 'The token from the resume link.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  resumeToken?: string;
}

/**
 * What a vendor's saved registration holds (T-2150, D-2430): the raw text of the registration form's inputs, the staff
 * draft's rules (D-384: nothing checked as a vendor, 500 characters a field, unknown keys refused). Never the commercial
 * terms, caps or status, and never the KYC files or the agreement tick: those are sent with the registration. Never the
 * identity, tax or bank numbers either (T-2340, D-22340): the vendor types them again before it sends the form, so no
 * clear number is ever stored in a draft.
 */
export class VendorRegistrationDraftData extends PickType(VendorDraftData, [
  'vendorType',
  'name',
  'city',
  'contactName',
  'contactPhone',
  'contactEmail',
  'gstin',
  'alternatePhone',
  'registeredAddress',
  'baseState',
  'basePin',
  'workingLocations',
] as const) {}

export class SaveVendorRegistrationDraftDto {
  @ApiProperty({ type: VendorRegistrationDraftData })
  @Type(() => VendorRegistrationDraftData)
  @ValidateNested()
  data: VendorRegistrationDraftData;
}

/** A later save of the same draft: the resume token names it (in the body, never the address). */
export class UpdateVendorRegistrationDraftDto extends SaveVendorRegistrationDraftDto {
  @ApiProperty({ description: 'The token from the resume link.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  token: string;
}

/** Opens a saved registration from its resume link (T-2150). Same shape as the staff resume (D-385). */
export class ResumeVendorRegistrationDraftDto extends ResumeVendorDraftDto {}

/**
 * The text part of a registration form (T-2065, D-2142): `data` is the JSON of `RegisterVendorDto`; the documents travel
 * as files next to it. `registrationFrom` turns it into the checked body.
 */
export class RegisterVendorFormDto {
  @ApiProperty({
    description: 'The registration details as JSON (`RegisterVendorDto`).',
  })
  @IsString({ message: 'Send the registration details.' })
  @MaxLength(60_000)
  data: string;
}

const NOT_JSON =
  'The registration details could not be read. Send the form again.';

const registrationPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  exceptionFactory: validationException,
});

/** The `data` JSON checked exactly like a JSON body: the global pipe's rules and its 400 shape. */
export async function registrationFrom(
  form: RegisterVendorFormDto,
): Promise<RegisterVendorDto> {
  let value: unknown;
  try {
    value = JSON.parse(form.data);
  } catch {
    throw new BadRequestException(NOT_JSON);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException(NOT_JSON);
  }
  const dto: unknown = await registrationPipe.transform(value, {
    type: 'body',
    metatype: RegisterVendorDto,
  });
  if (!(dto instanceof RegisterVendorDto)) {
    throw new BadRequestException(NOT_JSON);
  }
  return dto;
}
