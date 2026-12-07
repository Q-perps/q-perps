import { Inject, Injectable } from '@nestjs/common';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { QPerpsClient } from '@qperps/sdk';
import { API_ENV, type ApiEnv } from '../config/env.js';

/** One RPC connection and SDK client for the api; keys parsed once, never logged. */
@Injectable()
export class SolanaService {
  readonly connection: Connection;
  readonly client: QPerpsClient;
  readonly usdcMint: PublicKey | null;
  readonly mintAuthority: Keypair | null;

  constructor(@Inject(API_ENV) readonly env: ApiEnv) {
    this.connection = new Connection(env.SOLANA_RPC_URL, 'confirmed');
    this.client = new QPerpsClient({
      connection: this.connection,
      ...(env.VITE_PROGRAM_ID ? { programId: new PublicKey(env.VITE_PROGRAM_ID) } : {}),
    });
    this.usdcMint = env.USDC_MINT ? new PublicKey(env.USDC_MINT) : null;
    this.mintAuthority = env.TEST_USDC_MINT_AUTHORITY_JSON
      ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.TEST_USDC_MINT_AUTHORITY_JSON) as number[]))
      : null;
  }
}
