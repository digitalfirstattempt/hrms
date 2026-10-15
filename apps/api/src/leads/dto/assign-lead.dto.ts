import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** `POST /leads/:id/assign`: the requirement to put the lead's candidate forward for. */
export class AssignLeadDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a requirement.' })
  requirementId: string;
}
