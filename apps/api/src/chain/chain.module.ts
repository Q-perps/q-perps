import { Module } from '@nestjs/common';
import { ActivityService } from './activity.service.js';
import { ChainController } from './chain.controller.js';
import { FaucetService } from './faucet.service.js';
import { MarketService } from './market.service.js';
import { RpcController } from './rpc.controller.js';
import { SolanaService } from './solana.service.js';

@Module({
  controllers: [ChainController, RpcController],
  providers: [SolanaService, MarketService, FaucetService, ActivityService],
})
export class ChainModule {}
