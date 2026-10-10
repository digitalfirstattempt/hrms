import { OmitType } from '@nestjs/swagger';
import { CreateJoiningDto } from './create-joining.dto.js';

/**
 * `PATCH /joinings/:id`: the new joining date (a re-done date) and an optional reason. Both
 * are kept in the change log. The candidate cannot change.
 */
export class UpdateJoiningDto extends OmitType(CreateJoiningDto, [
  'submissionId',
] as const) {}
