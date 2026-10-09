import { PartialType } from '@nestjs/swagger';
import { CreateClientContactDto } from './create-client-contact.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged. `null` fails on `name`
 * and `isPrimary`; the other fields accept `null` to clear.
 */
export class UpdateClientContactDto extends PartialType(
  CreateClientContactDto,
  { skipNullProperties: false },
) {}
