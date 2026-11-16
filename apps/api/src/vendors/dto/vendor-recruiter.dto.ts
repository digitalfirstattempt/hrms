import { ApiProperty } from '@nestjs/swagger';
import { IsUUID, ValidateIf } from 'class-validator';

/** `PUT /vendor-recruiters/:vendorId` (T-1902, D-1735). `null` takes the mapping off. */
export class SetVendorRecruiterDto {
  /** The active Recruiter to map the vendor to, or `null` for none. */
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'Choose a recruiter, or none.' })
  recruiterId: string | null;
}
