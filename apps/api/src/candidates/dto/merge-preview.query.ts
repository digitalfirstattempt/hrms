import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class MergePreviewQuery {
  @ApiProperty({
    format: 'uuid',
    description: 'The duplicate that would be merged in.',
  })
  @IsUUID('all', { message: 'Choose the duplicate candidate.' })
  loserId: string;
}
