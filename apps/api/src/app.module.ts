import { Global, Module, type DynamicModule } from '@nestjs/common';
import { API_ENV, type ApiEnv } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { ChainModule } from './chain/chain.module.js';

/** The validated env as an injectable value (no process.env reads below this point). */
@Global()
@Module({})
class EnvModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return { module: EnvModule, providers: [{ provide: API_ENV, useValue: env }], exports: [API_ENV] };
  }
}

@Module({})
export class AppModule {
  static forRoot(env: ApiEnv): DynamicModule {
    return {
      module: AppModule,
      imports: [EnvModule.forRoot(env), HealthModule, ChainModule],
    };
  }
}
