import { Module } from '@nestjs/common';
import { ShutdownCoordinator } from '../common/shutdown.js';
import { HealthController } from './health.controller.js';

@Module({ controllers: [HealthController], providers: [ShutdownCoordinator], exports: [ShutdownCoordinator] })
export class HealthModule {}
