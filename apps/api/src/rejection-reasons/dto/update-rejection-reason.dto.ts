import { PartialType } from '@nestjs/swagger';
import { CreateRejectionReasonDto } from './create-rejection-reason.dto.js';

/** Every create field, all optional: a missing field is left unchanged. */
export class UpdateRejectionReasonDto extends PartialType(
  CreateRejectionReasonDto,
  { skipNullProperties: false },
) {}
