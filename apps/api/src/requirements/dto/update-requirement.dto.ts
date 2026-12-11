import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateRequirementDto } from './create-requirement.dto.js';

/**
 * Every create field except the client, all optional: a missing field is left unchanged. `null`
 * fails on the required columns (title, openings, status, priority) and clears the optional ones
 * (location, description, feePaise). A requirement never moves to another client: its
 * submissions and the Manager's scope belong to that client.
 */
export class UpdateRequirementDto extends PartialType(
  OmitType(CreateRequirementDto, ['clientId', 'userIds', 'vendorIds'] as const),
  { skipNullProperties: false },
) {}
