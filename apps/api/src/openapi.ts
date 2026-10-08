import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/**
 * The API's OpenAPI document. The web app generates its typed client from it (D-006).
 * Paths leave out the `/api/v1` prefix; the client's base URL carries it.
 */
export function createOpenApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('First Attempt HRMS API')
    .setVersion('1')
    .build();
  return SwaggerModule.createDocument(app, config, {
    ignoreGlobalPrefix: true,
  });
}
