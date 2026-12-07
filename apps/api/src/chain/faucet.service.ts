import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { USD } from '@qperps/sdk';
import { FaucetLedger } from './faucet.ledger.js';
import { SolanaService } from './solana.service.js';

@Injectable()
export class FaucetService {
  private readonly logger = new Logger('Faucet');
  private readonly ledger: FaucetLedger;

  constructor(private readonly sol: SolanaService) {
    this.ledger = new FaucetLedger(sol.env.FAUCET_PER_IP);
  }

  get enabled(): boolean {
    return this.sol.env.VITE_CLUSTER === 'devnet' && !!this.sol.usdcMint && !!this.sol.mintAuthority;
  }

  info() {
    return { enabled: this.enabled, amount: this.sol.env.FAUCET_USDC, mint: this.sol.usdcMint, windowHours: 24 };
  }

  async claim(walletStr: string, ip: string): Promise<{ signature: string; amount: number; tokenAccount: PublicKey }> {
    if (this.sol.env.VITE_CLUSTER !== 'devnet') throw new NotFoundException('The faucet is devnet only');
    const mint = this.sol.usdcMint;
    const authority = this.sol.mintAuthority;
    if (!mint || !authority) throw new ServiceUnavailableException('Faucet is not configured yet');

    let wallet: PublicKey;
    try {
      wallet = new PublicKey(walletStr);
    } catch {
      throw new BadRequestException('wallet must be a Solana address');
    }
    // A program address cannot sign for its tokens: refuse it rather than lock test USDC away.
    if (!PublicKey.isOnCurve(wallet.toBytes())) throw new BadRequestException('wallet must be a wallet address');

    const r = this.ledger.reserve(wallet.toBase58(), ip);
    if (!r.ok) {
      throw new HttpException(
        {
          statusCode: 429,
          message: r.reason === 'wallet' ? 'This wallet already claimed today' : 'Too many claims from this network',
          retryAt: new Date(r.retryAt).toISOString(),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const amount = BigInt(this.sol.env.FAUCET_USDC) * USD;
    const ata = getAssociatedTokenAddressSync(mint, wallet, true);
    try {
      const bal = await this.sol.connection.getTokenAccountBalance(ata).catch(() => null);
      if (bal && BigInt(bal.value.amount) >= amount) {
        r.release();
        throw new HttpException(
          { statusCode: 429, message: 'This wallet still holds test USDC from an earlier claim' },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const tx = new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, ata, wallet, mint),
        createMintToInstruction(mint, ata, authority.publicKey, amount),
      );
      const signature = await sendAndConfirmTransaction(this.sol.connection, tx, [authority], {
        commitment: 'confirmed',
      });
      this.logger.log(`claim ${wallet.toBase58()} ${signature}`);
      return { signature, amount: this.sol.env.FAUCET_USDC, tokenAccount: ata };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      r.release();
      this.logger.error(`mint failed: ${e instanceof Error ? e.message : String(e)}`);
      throw new ServiceUnavailableException('Faucet transaction failed, try again in a minute');
    }
  }
}
