// "Q account" panel: the keyless trader account, its WOTS key state, trading key, limits, deposit and faucet.
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { connectWallet } from '../../web3/index.js';
import { unitsToNumber } from './calc.js';
import { IS_DEVNET, explorerUrl } from './config.js';
import type { Core } from './core.js';
import { openDoc } from './docs-store.js';
import { useFlow } from './flow.js';
import { DASH, fmtPct, fmtSignedUsd, fmtUsd, shortAddr, shortHex } from './format.js';
import { PAPER_START, paperReset, paperView, usePaper } from './paper.js';
import { loadChain, useBalances, useTradersByWallet } from './hooks.js';
import { setAccount, setSeed } from './session.js';
import { Btn, PanelHead, Placeholder, Row, Skeleton, StepLog, V } from './ui.js';

const usd = (v: bigint | null | undefined) => (v === null || v === undefined ? DASH : fmtUsd(unitsToNumber(v)));

export function AccountPanel({ core }: { core: Core }) {
  const { session, t, trader, walletAddr, market } = core;
  const balances = useBalances(walletAddr, market?.usdcMint ?? null);
  const found = useTradersByWallet(walletAddr, !session.account && core.live);
  if (core.paper) return <PaperAccount core={core} />;

  return (
    <section className="qt-panel qt-account" aria-label="Q account">
      <PanelHead right={<span className="qt-tag qt-tag-pq">WOTS · SHA-256</span>}>Q account</PanelHead>

      {walletAddr && (
        <div className="qt-rows">
          <Row k="Wallet SOL">
            <V loading={balances.isPending}>{balances.data ? balances.data.sol.toFixed(4) : DASH}</V>
          </Row>
          <Row k="Wallet USDC">
            <V loading={balances.isPending}>{balances.data?.usdc != null ? usd(balances.data.usdc) : DASH}</V>
          </Row>
        </div>
      )}
      {IS_DEVNET && walletAddr && <Faucet wallet={walletAddr} />}

      {!session.account ? (
        <NoAccount core={core} found={found.data ?? []} />
      ) : trader.isPending ? (
        <div className="qt-rows" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} w="100%" h="1.1em" />
          ))}
        </div>
      ) : !t ? (
        <Placeholder
          title="Account not found"
          action={
            <button type="button" className="qt-link" onClick={() => setAccount(null)}>
              Forget this account
            </button>
          }
        >
          {shortAddr(session.account)} does not exist on this cluster yet
        </Placeholder>
      ) : (
        <AccountBody core={core} />
      )}
    </section>
  );
}

function NoAccount({ core, found }: { core: Core; found: { address: string; collateral: bigint }[] }) {
  const deployed = core.snap.data?.programDeployed;
  const disabled = !core.live;
  return (
    <div className="qt-noacc">
      <p className="qt-note">
        Margin lives on a program address with no private key. Withdrawals need a one-time post-quantum signature from
        your seed file
      </p>
      {found.map((a) => (
        <button key={a.address} type="button" className="qt-found" onClick={() => setAccount(a.address)}>
          <span>Account for this trading key</span>
          <span className="mono">
            {shortAddr(a.address)} · {usd(a.collateral)}
          </span>
        </button>
      ))}
      <div className="qt-actions">
        {core.wallet.status !== 'connected' ? (
          <Btn variant="acid" onClick={() => void connectWallet().catch(() => undefined)}>
            Connect wallet
          </Btn>
        ) : (
          <Btn variant="acid" onClick={() => openDoc('create')} disabled={disabled}>
            Create Q account
          </Btn>
        )}
        <Btn onClick={() => openDoc('load')}>Load seed file</Btn>
      </div>
      {disabled && !core.loadingMarket && (
        <p className="qt-note">
          {deployed ? 'Market not initialized yet' : 'Market not live yet'}: accounts open with the market
        </p>
      )}
    </div>
  );
}

function AccountBody({ core }: { core: Core }) {
  const qc = useQueryClient();
  const { t, session, walletAddr } = core;
  const flow = useFlow();
  if (!t) return null;
  const keyState = !t.tradingKey ? 'none' : t.tradingKey === walletAddr ? 'this wallet' : shortAddr(t.tradingKey);

  return (
    <>
      <div className="qt-rows">
        <Row k="Account">
          <a href={explorerUrl('address', t.address)} target="_blank" rel="noopener noreferrer">
            {shortAddr(t.address)}
          </a>
        </Row>
        <Row k="Free collateral">{usd(t.collateral)}</Row>
        <Row k="Key index" hint="WOTS key in use; every signature rotates to the next one">
          <span className="qt-key">#{t.nonce.toString()}</span>
        </Row>
        <Row k="PK hash">
          <span className="mono" title={t.keyPkHash}>
            {shortHex(t.keyPkHash, 8, 6)}
          </span>
        </Row>
        <Row k="Trading key">{keyState}</Row>
        <Row k="Max size">{t.tradingKey ? (t.maxPositionSize > 0n ? usd(t.maxPositionSize) : 'no limit') : DASH}</Row>
        <Row k="Daily loss">
          {t.dailyLossLimit > 0n ? `${usd(t.lossToday)} of ${usd(t.dailyLossLimit)}` : 'no limit'}
        </Row>
        <Row k="State">
          {t.frozen ? <span className="qt-frozen">Frozen</span> : <span className="qt-ok">Active</span>}
        </Row>
        <Row k="Open positions">{t.openPositions}</Row>
        <Row k="Seed file">
          {session.seed ? (
            <button type="button" className="qt-link" onClick={() => setSeed(null)}>
              loaded, forget
            </button>
          ) : (
            <span className="muted">not loaded</span>
          )}
        </Row>
      </div>

      {t.pending.active && (
        <div className="qt-pending">
          <span>
            Pending withdrawal {usd(t.pending.amount)} to {shortAddr(t.pending.recipient)}
          </span>
          <Btn
            disabled={!walletAddr || flow.running}
            onClick={() =>
              void loadChain().then((c) =>
                flow
                  .run(
                    [
                      { id: 'wallet', label: 'Wallet approves' },
                      { id: 'execute', label: 'Execute withdrawal' },
                    ],
                    (log) => c.executePending(walletAddr!, t, log),
                  )
                  .then(() => qc.invalidateQueries({ queryKey: ['qp'] })),
              )
            }
          >
            Execute
          </Btn>
        </div>
      )}
      <StepLog steps={flow.steps} error={flow.error} />

      {t.frozen && (
        <p className="qt-note qt-warn">
          Daily loss limit hit: trading is frozen until a post-quantum signature re-enables the trading key
        </p>
      )}

      <div className="qt-actions qt-actions-pq">
        <Btn variant="acid" className="qt-span2" onClick={() => openDoc('deposit')} disabled={!walletAddr}>
          Deposit USDC
        </Btn>
        <Btn variant="ink" onClick={() => openDoc('key')}>
          {t.frozen ? 'Unfreeze' : t.tradingKey ? 'Replace trading key' : 'Bind trading key'}
        </Btn>
        <Btn variant="ink" onClick={() => openDoc('withdraw')} disabled={t.collateral === 0n}>
          Withdraw
        </Btn>
        {t.tradingKey && (
          <Btn onClick={() => openDoc('disable')} title="Revoke the trading key with a post-quantum signature">
            Disable key
          </Btn>
        )}
      </div>
    </>
  );
}

function Faucet({ wallet }: { wallet: string }) {
  const qc = useQueryClient();
  const [state, setState] = useState<{ busy: boolean; msg: string | null; ok?: boolean }>({ busy: false, msg: null });
  const claim = async () => {
    setState({ busy: true, msg: null });
    try {
      const res = await fetch('/api/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wallet }),
      });
      const body = (await res.json().catch(() => ({}))) as { amount?: number; message?: string | string[] };
      if (!res.ok) {
        const m = Array.isArray(body.message) ? body.message[0] : body.message;
        throw new Error(res.status === 404 ? 'Faucet not available yet' : (m ?? `Faucet error ${res.status}`));
      }
      setState({ busy: false, ok: true, msg: `${body.amount ?? ''} test USDC sent` });
      void qc.invalidateQueries({ queryKey: ['qp', 'balances'] });
    } catch (e) {
      setState({ busy: false, ok: false, msg: e instanceof Error ? e.message : 'Faucet error' });
    }
  };
  return (
    <div className="qt-faucet">
      <Btn onClick={() => void claim()} disabled={state.busy}>
        {state.busy ? 'Minting' : 'Get test USDC'}
      </Btn>
      <a href="https://faucet.solana.com" target="_blank" rel="noopener noreferrer" className="qt-link">
        Test SOL
      </a>
      {state.msg && (
        <span className="qt-faucet-msg" data-ok={state.ok ? '' : undefined}>
          {state.msg}
        </span>
      )}
    </div>
  );
}

function PaperAccount({ core }: { core: Core }) {
  const book = usePaper();
  const open = book.positions.reduce(
    (a, p) => {
      const v = paperView(p, core.paperMarket);
      return { equity: a.equity + (v.equity ?? p.collateral), upnl: a.upnl + (v.pnl ?? 0n) - v.borrow };
    },
    { equity: 0n, upnl: 0n },
  );
  const equity = book.balance + open.equity;
  const realized = book.fills.reduce((a, f) => a + f.net, 0n);
  return (
    <section className="qt-panel qt-account" aria-label="Paper account">
      <PanelHead right={<span className="qt-tag">Simulated</span>}>Paper account</PanelHead>
      <div className="qt-rows">
        <Row k="Equity">{usd(equity)}</Row>
        <Row k="Free balance">{usd(book.balance)}</Row>
        <Row k="Unrealized PnL">
          <span data-sign={open.upnl >= 0n ? 'up' : 'down'}>{fmtSignedUsd(unitsToNumber(open.upnl))}</span>
        </Row>
        <Row k="Realized PnL">
          <span data-sign={realized >= 0n ? 'up' : 'down'}>{fmtSignedUsd(unitsToNumber(realized))}</span>
        </Row>
        <Row k="Return">{fmtPct(((Number(equity) - Number(PAPER_START)) / Number(PAPER_START)) * 100)}</Row>
      </div>
      <p className="qt-note">
        Starts with $10,000 of paper USDC. Same rules as the live market: live price, 0.1% fee, borrow fee, liquidation
        below 10%. Stored in this browser only
      </p>
      <Btn onClick={() => paperReset()}>Reset to $10,000</Btn>
    </section>
  );
}
