import { ApiProperty } from '@nestjs/swagger';
import { OmitType, PartialType } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { CreateEmployerContributionComponentDto } from './create-employer-contribution-component.dto.js';

/**
 * `POST /employer-contribution-components/:id/versions` (T-900, D-357): a new version from `effectiveFrom`. Every field left out
 * keeps the value of the version it follows; the name stays. The version it follows ends the day before.
 */
export class ReviseEmployerContributionComponentDto extends OmitType(
  PartialType(CreateEmployerContributionComponentDto, {
    skipNullProperties: false,
  }),
  ['name', 'effectiveFrom'] as const,
) {
  @ApiProperty({
    example: '2026-10-01',
    description: 'First day of the new version.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the start day as YYYY-MM-DD.',
  })
  effectiveFrom: string;
}
