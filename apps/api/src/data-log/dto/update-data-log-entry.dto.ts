import { PartialType } from '@nestjs/swagger';
import { CreateDataLogEntryDto } from './create-data-log-entry.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on the
 * required columns (name, phone, source, status) and clears the next follow-up and the remark.
 * An archived row cannot be edited (404).
 */
export class UpdateDataLogEntryDto extends PartialType(CreateDataLogEntryDto, {
  skipNullProperties: false,
}) {}
