import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

/** Publish a requirement to every active vendor, or withdraw it so only its assigned vendors see it (T-848, D-210). */
export class SetVendorPublicationDto {
  @ApiProperty()
  @IsBoolean({ message: 'Choose whether vendors can see this requirement.' })
  published: boolean;
}
