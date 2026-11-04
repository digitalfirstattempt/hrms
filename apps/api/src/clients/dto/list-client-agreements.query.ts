import {
  CLIENT_AGREEMENT_KINDS,
  CLIENT_AGREEMENT_STATUSES,
  type ClientAgreementKind,
  type ClientAgreementStatus,
} from '@fa/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { Transform } from 'class-transformer';
import { PaginationQuery } from '../../common/pagination.query.js';

/** `q` matches the title. Archived agreements are left out unless `archived=true`. */
export class ListClientAgreementsQuery extends PaginationQuery {
  @ApiPropertyOptional({ enum: CLIENT_AGREEMENT_KINDS })
  @IsOptional()
  @IsIn(CLIENT_AGREEMENT_KINDS, { message: 'Choose a valid kind.' })
  kind?: ClientAgreementKind;

  @ApiPropertyOptional({ enum: CLIENT_AGREEMENT_STATUSES })
  @IsOptional()
  @IsIn(CLIENT_AGREEMENT_STATUSES, { message: 'Choose a valid status.' })
  status?: ClientAgreementStatus;

  @ApiPropertyOptional({ description: 'Also list archived agreements.' })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean({ message: 'Archived must be true or false.' })
  archived?: boolean;
}
