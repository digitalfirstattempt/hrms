import { MAX_VENDOR_AGREEMENT_BODY, type Page } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
import { PersonSummary } from '../../common/person-summary.response.js';
import { trim } from '../../common/text.js';
import { CreateVendorDto } from './create-vendor.dto.js';

export class PublishVendorAgreementTermsDto {
  @ApiProperty({ maxLength: MAX_VENDOR_AGREEMENT_BODY })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter the agreement text.' })
  @MaxLength(MAX_VENDOR_AGREEMENT_BODY, {
    message: `At most ${MAX_VENDOR_AGREEMENT_BODY} characters.`,
  })
  body: string;
}

/** The PDF of an agreement version (T-2066, D-2202): its name and size; the file comes from the version's download. */
export class VendorAgreementPdfResponse {
  @ApiProperty({ example: 'vendor-agreement-v2.pdf' }) fileName: string;
  @ApiProperty({ example: 120_000 }) sizeBytes: number;
}

export class VendorAgreementTermsResponse {
  @ApiProperty({ example: 1 }) version: number;
  @ApiProperty() body: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  publishedAt: string | null;
  /** The version's PDF, or null when it was published as text only (and for the built-in first version). */
  @ApiProperty({ type: VendorAgreementPdfResponse, nullable: true })
  pdf: VendorAgreementPdfResponse | null;
}

/** One published version in the history (T-2106): who published it and when, its text and PDF. Never changed after. */
export class VendorAgreementTermsVersionResponse {
  @ApiProperty({ example: 2 }) version: number;
  @ApiProperty() body: string;
  @ApiProperty({ type: String, format: 'date-time' }) publishedAt: string;
  @ApiProperty({ type: PersonSummary }) publishedBy: PersonSummary;
  @ApiProperty({ type: VendorAgreementPdfResponse, nullable: true })
  pdf: VendorAgreementPdfResponse | null;
  /** How many vendors (all agencies) accepted exactly this version. */
  @ApiProperty() acceptedCount: number;
}

export class VendorAgreementTermsVersionPage implements Page<VendorAgreementTermsVersionResponse> {
  @ApiProperty({ type: [VendorAgreementTermsVersionResponse] })
  items: VendorAgreementTermsVersionResponse[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}

/** The wizard's final body: the vendor only. The vendor accepts the agreement itself in the portal (T-1718, D-1718). */
export class SubmitVendorDraftDto extends CreateVendorDto {}

/** Body of the staff acceptance on a vendor's behalf (T-1717, D-1710). */
export class AcceptVendorAgreementDto {
  @ApiProperty({ example: 2, description: 'The version in force.' })
  @IsInt({ message: 'Name the agreement version.' })
  @Min(1, { message: 'Name the agreement version.' })
  version: number;
}

export class VendorAgreementStatusResponse {
  @ApiProperty({ type: Number, nullable: true }) acceptedVersion: number | null;
  @ApiProperty() currentVersion: number;
  @ApiProperty() accepted: boolean;
}
