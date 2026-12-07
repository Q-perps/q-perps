import 'reflect-metadata';
import { ClassSerializerInterceptor, ConsoleLogger, ValidationPipe, type LogLevel } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { JsonSafeInterceptor } from './common/json-safe.interceptor.js';
import type { ApiEnv } from './config/env.js';
import { setupApiDocs } from './docs/api-docs.js';

/** Public prefix of the api: the reverse proxy routes /api/* to this service. */
export const API_PREFIX = 'api';

const LOG_LEVELS: LogLevel[] = ['log', 'warn', 'error', 'fatal'];

export async function bootstrap(env: ApiEnv): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), {
    logger: new ConsoleLogger({ json: env.LOG_JSON, logLevels: LOG_LEVELS }),
    bufferLogs: true,
  });
  // Exactly one reverse-proxy hop in front: req.ip is the visitor, not the proxy.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.setGlobalPrefix(API_PREFIX, { exclude: ['healthz', 'readyz'] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalInterceptors(
    new ClassSerializerInterceptor(app.get(Reflector)),
    // Innermost: runs first on the response, so PublicKey/bigint become strings before class-transformer.
    new JsonSafeInterceptor(),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
  // OpenAPI document and Swagger UI under /api/docs: local runs only (src/docs/api-docs.ts says why).
  if (env.API_DOCS) setupApiDocs(app, API_PREFIX);
  await app.listen(env.PORT, '0.0.0.0');
  return app;
}
