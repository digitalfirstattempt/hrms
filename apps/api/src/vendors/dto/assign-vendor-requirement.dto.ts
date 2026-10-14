import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** Shares one requirement with the vendor (T-705, D-049). */
export class AssignVendorRequirementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the requirement to share.' })
  requirementId: string;
}
