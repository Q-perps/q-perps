// OpenAPI document and Swagger UI of the api (@nestjs/swagger), under the api's own prefix, so the dev server's proxy
// and the reverse proxy route them like any other api path:
//   /api/docs                the UI
//   /api/docs/openapi.json   the document (OpenAPI 3)
//
// Off unless API_DOCS=1. `bun run dev:api` turns it on locally. In production it stays off: the document would
// list every route of the api to anyone who asks.
//
// The schemas come from @ApiProperty on the DTO classes (class-validator checks the input, @ApiProperty describes it;
// both read the limits from @qperps/shared). Routes outside the prefix (the probes) are excluded with
// @ApiExcludeController.

import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';

/** Path of the UI under the api prefix; the document is `<prefix>/docs/openapi.json`. */
export const DOCS_PATH = 'docs';

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('API')
    .setDescription('BigInt ids and Decimal amounts travel as strings.')
    .setVersion('1')
    .build();
  return SwaggerModule.createDocument(app, config);
}

export function setupApiDocs(app: INestApplication, prefix: string): void {
  const path = `${prefix}/${DOCS_PATH}`;
  SwaggerModule.setup(path, app, buildOpenApiDocument(app), {
    jsonDocumentUrl: `${path}/openapi.json`,
    raw: ['json'],
    customSiteTitle: 'API',
    // No request to validator.swagger.io from the page.
    swaggerOptions: { validatorUrl: null },
  });
}
