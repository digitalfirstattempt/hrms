import { PartialType } from '@nestjs/swagger';
import { CreateClientProspectDto } from './create-client-prospect.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on the
 * required columns (company, source) and clears the optional ones. A won or lost prospect is
 * edited the same way; an archived one cannot be (404).
 */
export class UpdateClientProspectDto extends PartialType(
  CreateClientProspectDto,
  { skipNullProperties: false },
) {}
