import { MAX_DISBURSEMENT_BATCH } from '@fa/shared';
import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsUUID,
} from 'class-validator';
import { DisbursementReferenceFields } from './record-disbursement.dto.js';

/**
 * `POST /payroll-disbursements/batch` (T-902, D-339): one bank file paid several payslips under one reference. Each
 * payslip is paid what is still owed on it, in full; one that is not payable fails the whole batch.
 */
export class BatchDisbursementDto extends DisbursementReferenceFields {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: MAX_DISBURSEMENT_BATCH,
  })
  @IsArray({ message: 'Choose the payslips.' })
  @ArrayMinSize(1, { message: 'Choose at least one payslip.' })
  @ArrayMaxSize(MAX_DISBURSEMENT_BATCH, {
    message: `A batch can name at most ${MAX_DISBURSEMENT_BATCH} payslips.`,
  })
  @ArrayUnique({ message: 'A payslip can be named only once.' })
  @IsUUID('all', { each: true, message: 'Choose valid payslips.' })
  payslipIds: string[];
}
