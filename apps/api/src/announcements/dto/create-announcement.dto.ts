import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { trim } from '../../common/text.transform.js';

/** Who it reaches is not a field: it follows the author's reporting line (D-014). */
export class CreateAnnouncementDto {
  @ApiProperty({ example: 'Office closed on Friday', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Enter a title.' })
  @MaxLength(120, { message: 'Keep the title to 120 characters or fewer.' })
  title: string;

  @ApiProperty({ maxLength: 4000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Write the message.' })
  @MaxLength(4000, {
    message: 'Keep the message to 4000 characters or fewer.',
  })
  body: string;
}
