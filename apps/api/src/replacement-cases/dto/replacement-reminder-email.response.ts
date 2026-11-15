import { ApiProperty } from '@nestjs/swagger';

export class ReplacementReminderEmailResponse {
  @ApiProperty({
    description: 'Addresses the email went to, CC included.',
    example: 3,
  })
  recipients: number;
}
