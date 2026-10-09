import { PartialType } from '@nestjs/swagger';
import { CreateCandidateDto } from './create-candidate.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on the
 * required columns (name, phone) and clears the optional ones. A new phone or email must not
 * belong to another candidate (409). The owner does not change here.
 */
export class UpdateCandidateDto extends PartialType(CreateCandidateDto, {
  skipNullProperties: false,
}) {}
