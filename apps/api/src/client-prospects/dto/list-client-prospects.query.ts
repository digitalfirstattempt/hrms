import {
  CLIENT_PROSPECT_STAGES,
  INQUIRY_SOURCES,
  type ClientProspectStage,
  type InquirySource,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the company, contact or email (ignoring case). Archived prospects are left out. Newest first. */
export class ListClientProspectsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CLIENT_PROSPECT_STAGES })
  @IsOptional()
  @IsIn(CLIENT_PROSPECT_STAGES, { message: 'Choose a valid stage.' })
  stage?: ClientProspectStage;

  @ApiPropertyOptional({ enum: INQUIRY_SOURCES })
  @IsOptional()
  @IsIn(INQUIRY_SOURCES, { message: 'Choose a valid source.' })
  source?: InquirySource;
}
