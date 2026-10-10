import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

/** `POST /submissions`: put a candidate forward for a requirement. It starts at Interested. */
export class CreateSubmissionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a candidate.' })
  candidateId: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID('all', { message: 'Choose a requirement.' })
  requirementId: string;
}
