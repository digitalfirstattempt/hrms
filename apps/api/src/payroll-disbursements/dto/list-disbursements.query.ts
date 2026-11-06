import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** The recorded payments of one payslip, newest first. `q` is not used. */
export class ListDisbursementsQuery extends PaginationQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a payslip.' })
  payslipId: string;
}
