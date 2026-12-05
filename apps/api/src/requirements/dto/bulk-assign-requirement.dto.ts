import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from 'class-validator';
import { MAX_ASSIGNEES } from '../requirements.service.js';

/** Most vendors one bulk send may name. A requirement has no cap on vendors; this only bounds the request. */
export const MAX_BULK_VENDORS = 100;

/** Drops repeated ids, keeping the first of each, so `[a, a]` is one target. Anything not an array is left for `IsArray`. */
const unique = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value) ? [...new Set(value)] : value;

/**
 * `POST /requirements/:id/assignments/bulk` (T-2445, D-22445): puts many team leads and recruiters on a requirement and
 * shares it with many vendors in one request. Name at least one of either; the service answers 400 when both are empty.
 */
export class BulkAssignRequirementDto {
  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description: 'Team leads and recruiters to put on the requirement.',
  })
  @IsOptional()
  @Transform(unique)
  @IsArray({ message: 'Choose the team leads and recruiters as a list.' })
  @ArrayMaxSize(MAX_ASSIGNEES, {
    message: `Choose at most ${MAX_ASSIGNEES} people at a time.`,
  })
  @IsUUID('all', {
    each: true,
    message: 'Choose a team lead or recruiter.',
  })
  userIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    description:
      'Vendors to share the requirement with. Needs the vendors assign permission.',
  })
  @IsOptional()
  @Transform(unique)
  @IsArray({ message: 'Choose the vendors as a list.' })
  @ArrayMaxSize(MAX_BULK_VENDORS, {
    message: `Choose at most ${MAX_BULK_VENDORS} vendors at a time.`,
  })
  @IsUUID('all', { each: true, message: 'Choose a vendor.' })
  vendorIds?: string[];
}
