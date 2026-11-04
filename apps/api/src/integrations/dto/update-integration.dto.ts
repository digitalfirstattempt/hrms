import { PartialType } from '@nestjs/swagger';
import { CreateIntegrationDto } from './create-integration.dto.js';

/** `PATCH /integrations/:id`: any of the three fields; one left out stays as it is. */
export class UpdateIntegrationDto extends PartialType(CreateIntegrationDto) {}
