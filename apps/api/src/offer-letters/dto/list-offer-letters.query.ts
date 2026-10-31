import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** The versions of one candidate's letter, newest first. */
export class ListOfferLettersQuery extends PaginationQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate from the pipeline.' })
  submissionId: string;
}
