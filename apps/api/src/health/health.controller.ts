// Probes: outside the /api prefix, so the public proxy never exposes them.
//   /healthz — liveness: answers without touching dependencies.
//   /readyz  — readiness: 503 as soon as shutdown has started. The site has no database (the faucet ledger is
//              in memory), and the Solana RPC is someone else's service: an RPC outage must not take the api out
//              of rotation, the routes report it themselves ({live:false} / 503).

import { Controller, Get, HttpCode, ServiceUnavailableException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ShutdownCoordinator } from '../common/shutdown.js';

@ApiExcludeController()
@Controller()
export class HealthController {
  constructor(private readonly shutdown: ShutdownCoordinator) {}

  @Get('healthz')
  @HttpCode(200)
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Get('readyz')
  ready(): { status: 'ready' } {
    if (this.shutdown.shuttingDown) throw new ServiceUnavailableException('shutting down');
    return { status: 'ready' };
  }
}
