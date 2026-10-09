import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateRequirementDto } from './create-requirement.dto.js';

/**
 * Every create field except the client, all optional: a missing field is left unchanged, and
 * `null` fails validation (every column is required). A requirement never moves to another
 * client: its submissions and the Manager's scope belong to that client.
 */
export class UpdateRequirementDto extends PartialType(
  OmitType(CreateRequirementDto, ['clientId'] as const),
  { skipNullProperties: false },
) {}
