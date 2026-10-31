import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

/** A person changing their own password: staff (T-787, D-122) or a vendor (T-706, D-080). One rule for both. */
export class ChangePasswordDto {
  @ApiProperty({ format: 'password' })
  @IsString()
  @IsNotEmpty({ message: 'Enter your current password.' })
  @MaxLength(256)
  currentPassword: string;

  /** Stored only as an argon2 hash. Must differ from the current password. */
  @ApiProperty({ format: 'password', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Use at least 8 characters for the password.' })
  @MaxLength(256)
  newPassword: string;
}
