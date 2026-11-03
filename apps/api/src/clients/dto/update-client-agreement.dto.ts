import { PartialType } from '@nestjs/swagger';
import { CreateClientAgreementDto } from './create-client-agreement.dto.js';

/** Every create field, all optional: a missing field is left unchanged. `null` clears only `expiresOn`. */
export class UpdateClientAgreementDto extends PartialType(
  CreateClientAgreementDto,
  { skipNullProperties: false },
) {}
