import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** The invoice whose candidates a replacement credit note may name (T-2524). */
export class ReplacementLinesQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a valid invoice.' })
  invoiceId: string;
}
