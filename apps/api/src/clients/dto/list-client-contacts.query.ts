import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { PaginationQuery } from '../../common/pagination.query.js';

export const CLIENT_CONTACT_ORDERS = ['primary', 'escalation'] as const;
export type ClientContactOrder = (typeof CLIENT_CONTACT_ORDERS)[number];

export class ListClientContactsQuery extends PaginationQuery {
  @ApiPropertyOptional({
    enum: CLIENT_CONTACT_ORDERS,
    default: 'primary',
    description:
      'primary: primary contact first, then name. escalation: by function, then escalation level, then name (the matrix, T-834).',
  })
  @IsOptional()
  @IsIn(CLIENT_CONTACT_ORDERS, { message: 'Pick a valid order.' })
  order: ClientContactOrder = 'primary';
}
