import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  JOINING_DOCUMENT_STATUSES,
  type JoiningDocumentStatus,
} from '@fa/shared';

/** `PATCH /joinings/:id/documents/:documentType`: where one document stands now (T-768, D-121). */
export class SetJoiningDocumentDto {
  @ApiProperty({ enum: JOINING_DOCUMENT_STATUSES })
  @IsIn(JOINING_DOCUMENT_STATUSES, {
    message: 'Choose Pending, Received or Waived.',
  })
  status: JoiningDocumentStatus;
}
