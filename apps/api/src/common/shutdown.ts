// Graceful stop on SIGTERM: tini → Nest → this coordinator.
//   1. ready = false (readiness answers 503, the orchestrator and proxy stop routing here);
//   2. wait SHUTDOWN_DRAIN_MS for that to take effect;
//   3. close the server: no new connections, idle keep-alive sockets closed, in-flight requests finish;
//   4. a hard deadline (SHUTDOWN_DEADLINE_MS) exits with code 1 if something hangs;
//   5. onApplicationShutdown hooks run afterwards: Prisma disconnects, traces are flushed.
// Drain + deadline stay below terminationGracePeriodSeconds (10 s).

import { Inject, Injectable, Logger, type BeforeApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Server } from 'node:http';
import { API_ENV, type ApiEnv } from '../config/env.js';

@Injectable()
export class ShutdownCoordinator implements BeforeApplicationShutdown {
  private readonly logger = new Logger('Shutdown');
  private stopping = false;

  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  get shuttingDown(): boolean {
    return this.stopping;
  }

  async beforeApplicationShutdown(signal?: string): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.logger.log(`${signal ?? 'shutdown'}: draining for ${this.env.SHUTDOWN_DRAIN_MS} ms`);
    const deadline = setTimeout(() => {
      this.logger.error(`still running ${this.env.SHUTDOWN_DEADLINE_MS} ms after the drain: exiting`);
      process.exit(1);
    }, this.env.SHUTDOWN_DRAIN_MS + this.env.SHUTDOWN_DEADLINE_MS);
    deadline.unref();
    await new Promise((resolve) => setTimeout(resolve, this.env.SHUTDOWN_DRAIN_MS));
    const server = this.adapterHost.httpAdapter?.getHttpServer() as Server | undefined;
    if (server?.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
      });
    }
    this.logger.log('server closed');
  }
}
