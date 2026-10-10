import { PartialType } from '@nestjs/swagger';
import { CreateLeadDto } from './create-lead.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on the
 * required columns (name, phone, source) and clears the optional ones. Only an open lead can be
 * edited; a converted one is the candidate's now (409). The owner does not change here.
 */
export class UpdateLeadDto extends PartialType(CreateLeadDto, {
  skipNullProperties: false,
}) {}
