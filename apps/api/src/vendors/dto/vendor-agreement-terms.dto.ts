import { MAX_VENDOR_AGREEMENT_BODY } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, MaxLength, Min } from 'class-validator';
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

export class VendorAgreementTermsResponse {
  @ApiProperty({ example: 1 }) version: number;
  @ApiProperty() body: string;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  publishedAt: string | null;
}

/** The wizard's final body: the vendor plus the agreement version the person accepted (T-1652, D-1701). */
export class SubmitVendorDraftDto extends CreateVendorDto {
  @ApiProperty({
    example: 1,
    description: 'The agreement version the person read and accepted.',
  })
  @IsInt({ message: 'Accept the vendor agreement.' })
  @Min(1, { message: 'Accept the vendor agreement.' })
  acceptedAgreementVersion: number;
}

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
