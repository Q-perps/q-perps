import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PublicKey } from '@solana/web3.js';
import { IsString, Matches } from 'class-validator';
import type { Request } from 'express';
import { ActivityService } from './activity.service.js';
import { FaucetService } from './faucet.service.js';
import { MarketService } from './market.service.js';

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export class FaucetDto {
  @ApiProperty({ description: 'Solana wallet address', pattern: BASE58.source })
  @IsString()
  @Matches(BASE58, { message: 'wallet must be a Solana address' })
  wallet: string;
}

/** `?asset=` -> 0..2; anything else is a 400 (never a silent fallback to another market). */
function parseAsset(v: string | undefined): number {
  if (v === undefined || v === '') return 0;
  if (!/^[0-2]$/.test(v)) throw new BadRequestException('asset must be 0 (SOL), 1 (BTC) or 2 (ETH)');
  return Number(v);
}

@ApiTags('chain')
@Controller()
export class ChainController {
  constructor(
    private readonly market: MarketService,
    private readonly faucet: FaucetService,
    private readonly activity: ActivityService,
  ) {}

  /** Public trade tape (opens, closes, liquidations) and top traders by realized PnL, from the program's events. */
  @Get('activity')
  @ApiOkResponse({ description: 'Amounts are 6-decimal integers as strings; trader is the TraderAccount address' })
  getActivity() {
    return this.activity.view();
  }

  /** Market, pool, OI, borrow rates and oracle; `{live:false}` while the program or market is absent. Cached 3 s. */
  @Get('market')
  @ApiOkResponse({ description: 'Amounts and prices are 6-decimal integers as strings; rates in 1e9 units' })
  getMarket() {
    return this.market.market();
  }

  /** Open positions, all or of one trader account (`owner` = the TraderAccount PDA). Cached 3 s. */
  @Get('positions')
  @ApiQuery({ name: 'owner', required: false, description: 'TraderAccount address' })
  getPositions(@Query('owner') owner?: string) {
    if (owner === undefined || owner === '') return this.market.positions(null);
    if (!BASE58.test(owner)) throw new BadRequestException('owner must be a Solana address');
    return this.market.positions(new PublicKey(owner));
  }

  /** On-chain Pyth price of a market (the program's oracle) with its age. `asset`: 0 SOL (default), 1 BTC, 2 ETH. */
  @Get('oracle')
  @ApiQuery({ name: 'asset', required: false, description: '0 SOL, 1 BTC, 2 ETH' })
  getOracle(@Query('asset') asset?: string) {
    return this.market.oracle(parseAsset(asset));
  }

  /** Latest Hermes update bytes for `buildPriceRefreshTransactions(conn, wallet, { updateData })`. */
  @Get('oracle/update')
  @ApiQuery({ name: 'asset', required: false, description: '0 SOL, 1 BTC, 2 ETH' })
  async getOracleUpdate(@Query('asset') asset?: string) {
    const u = await this.market.oracleUpdate(parseAsset(asset)).catch(() => {
      throw new ServiceUnavailableException('Price service unavailable');
    });
    if (!u) throw new ServiceUnavailableException('Price updates are not configured');
    return u;
  }

  @Get('faucet')
  getFaucet() {
    return this.faucet.info();
  }

  /** Devnet only: 1,000 test USDC per wallet per 24 h (and a few per IP). */
  @Post('faucet')
  @HttpCode(200)
  claim(@Body() body: FaucetDto, @Req() req: Request) {
    return this.faucet.claim(body.wallet, req.ip ?? 'unknown');
  }
}
