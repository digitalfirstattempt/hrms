import { PartialType } from '@nestjs/swagger';
import { CreateClientDto } from './create-client.dto.js';

/**
 * Every create field, all optional: a missing field is left unchanged.
 * `skipNullProperties: false` makes `null` fail on required columns (name, manager, status, fee
 * model); the nullable ones accept `null` to clear. Only the Owner may change `managerId`.
 */
export class UpdateClientDto extends PartialType(CreateClientDto, {
  skipNullProperties: false,
}) {}
