import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsISO8601, IsUUID, Matches } from 'class-validator';
import {
  REQUIREMENT_COVER_STATUSES,
  type Page,
  type RequirementCoverStatus,
} from '@fa/shared';
import { trim } from '../../common/text.js';
import { AssigneeSummary } from '../../requirements/dto/requirement.response.js';

/** `toUserId` becomes the vendor's mapped recruiter in place of the current one from `startsOn` to `endsOn` (India days, both included). */
export class CreateVendorCoverDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose the recruiter who covers.' })
  toUserId: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-11-20' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the start date as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real start date.' })
  startsOn: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-11-27' })
  @Transform(trim)
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Enter the end date as YYYY-MM-DD.',
  })
  @IsISO8601({ strict: true }, { message: 'Enter a real end date.' })
  endsOn: string;
}

export class VendorCoverResponse {
  @ApiProperty({ format: 'uuid' })
  id: string;

  /** The recruiter the vendor goes back to. */
  @ApiProperty({ type: AssigneeSummary })
  fromUser: AssigneeSummary;

  /** The recruiter mapped to the vendor during the cover. */
  @ApiProperty({ type: AssigneeSummary })
  toUser: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date' })
  startsOn: string;

  @ApiProperty({ type: String, format: 'date' })
  endsOn: string;

  @ApiProperty({ enum: REQUIREMENT_COVER_STATUSES })
  status: RequirementCoverStatus;

  @ApiProperty({ type: AssigneeSummary })
  createdBy: AssigneeSummary;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class VendorCoverPage implements Page<VendorCoverResponse> {
  @ApiProperty({ type: [VendorCoverResponse] })
  items: VendorCoverResponse[];

  @ApiProperty()
  total: number;

  @ApiProperty()
  page: number;

  @ApiProperty()
  pageSize: number;
}
