// Post-quantum actions as light "paper documents" over the vault: create account (seed file), load seed,
// bind / replace / disable the trading key, withdraw. Every signature is WOTS, made locally from the seed file.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parseUsd, unitsToNumber } from './calc.js';
import type { SeedInfo } from './chain.js';
import type { Core } from './core.js';
import { closeDoc, finishDoc, openDoc, useDoc, useNotice, type DocKind } from './docs-store.js';
import { keyPlan, useFlow, withdrawPlan } from './flow.js';
import { DASH, fmtUsd, shortAddr, shortHex } from './format.js';
import { loadChain, useBalances } from './hooks.js';
import { setAccount, setSeed } from './session.js';
import { Btn, CornerMarks, StepLog } from './ui.js';

const usd = (v: bigint) => fmtUsd(unitsToNumber(v));

const TITLES: Record<DocKind, { no: string; kind: string; title: string }> = {
  create: { no: 'QP-01', kind: 'Account genesis', title: 'Create a Q account' },
  load: { no: 'QP-02', kind: 'Key material', title: 'Load your seed file' },
  key: { no: 'QP-03', kind: 'Trading key intent', title: 'Trading key' },
  disable: { no: 'QP-04', kind: 'Trading key intent', title: 'Disable trading key' },
  withdraw: { no: 'QP-05', kind: 'Withdrawal intent', title: 'Withdraw' },
  deposit: { no: 'QP-08', kind: 'Collateral deposit', title: 'Deposit USDC' },
};

export function DocHost({ core }: { core: Core }) {
  const doc = useDoc();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!doc) return;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && closeDoc();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [doc]);
  if (!doc) return <Notice />;
  const meta = TITLES[doc];
  const t = core.t;
  const title =
    doc === 'key' && t
      ? t.frozen
        ? 'Unfreeze trading'
        : t.tradingKey
          ? 'Replace trading key'
          : 'Bind trading key'
      : meta.title;
  return (
    <>
      <Notice />
      <div className="qt-doc-back" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && closeDoc()}>
        <div className="qt-doc" role="dialog" aria-modal="true" aria-labelledby="qt-doc-title" tabIndex={-1} ref={ref}>
          <CornerMarks />
          <header className="qt-doc-head">
            <span className="qt-doc-no">
              {meta.no} · {meta.kind}
            </span>
            <button type="button" className="qt-doc-x" aria-label="Close" onClick={closeDoc}>
              ×
            </button>
          </header>
          <h2 id="qt-doc-title" className="qt-doc-title">
            {title}
          </h2>
          {doc === 'create' && <CreateDoc core={core} />}
          {doc === 'load' && <LoadDoc core={core} />}
          {(doc === 'key' || doc === 'disable') && <KeyDoc core={core} disable={doc === 'disable'} />}
          {doc === 'withdraw' && <WithdrawDoc core={core} />}
          {doc === 'deposit' && <DepositDoc core={core} />}
        </div>
      </div>
    </>
  );
}

function Sec({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="qt-doc-sec">
      <h3>
        <i>§{n}</i> {title}
      </h3>
      {children}
    </section>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- create ----------

function CreateDoc({ core }: { core: Core }) {
  const qc = useQueryClient();
  const [gen, setGen] = useState<{ info: SeedInfo; file: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [ack, setAck] = useState(false);
  const flow = useFlow();
  const wallet = core.walletAddr;

  const generate = async () => {
    const c = await loadChain();
    const s = c.newSeed();
    setGen({ info: s.info, file: s.file });
    setSaved(false);
    setAck(false);
  };
  const create = async () => {
    if (!gen || !wallet) return;
    const c = await loadChain();
    const acc = await flow.run(
      [
        { id: 'wallet', label: 'Wallet approves 1 transaction (rent for the account)' },
        { id: 'create', label: 'Create the keyless account with the hash of key #0' },
      ],
      (log) => c.createAccount(wallet, gen.info, log),
    );
    if (acc) {
      setAccount(acc);
      setSeed(gen.info);
      void qc.invalidateQueries({ queryKey: ['qp'] });
    }
  };

  return (
    <>
      <p className="qt-doc-lede">
        Your account is a program address with no private key. Withdrawals are signed with one-time WOTS keys derived
        from a seed file that only you hold
      </p>
      <div className="qt-doc-warn" role="note">
        <strong>The seed file is the only way to withdraw</strong>
        <span>
          It is generated in this browser and never sent anywhere. Lose it and the margin stays locked forever; leak it
          and anyone can withdraw. Store it offline
        </span>
      </div>
      <Sec n={1} title="Generate the seed file">
        {gen ? (
          <dl className="qt-doc-dl">
            <dt>Key #0 pk hash</dt>
            <dd className="mono">{shortHex(gen.info.firstPkHash, 12, 8)}</dd>
            <dt>Account address</dt>
            <dd className="mono">{shortAddr(gen.info.account)}</dd>
          </dl>
        ) : (
          <Btn variant="ink" onClick={() => void generate()}>
            Generate locally
          </Btn>
        )}
      </Sec>
      <Sec n={2} title="Save qperps-seed.json">
        <div className="qt-doc-row">
          <Btn
            variant="ink"
            disabled={!gen}
            onClick={() => {
              if (!gen) return;
              download('qperps-seed.json', gen.file);
              setSaved(true);
            }}
          >
            {saved ? 'Download again' : 'Download seed file'}
          </Btn>
        </div>
        <label className="qt-doc-check">
          <input type="checkbox" checked={ack} disabled={!saved} onChange={(e) => setAck(e.target.checked)} />
          <span>I stored the seed file offline and understand it cannot be recovered</span>
        </label>
      </Sec>
      <Sec n={3} title="Create the account on chain">
        {!wallet ? (
          <p className="qt-doc-mute">Connect a wallet to pay the account rent</p>
        ) : (
          <Btn variant="ink" disabled={!gen || !ack || flow.running || flow.done} onClick={() => void create()}>
            {flow.done ? 'Account created' : flow.running ? 'Creating' : 'Create account'}
          </Btn>
        )}
        <StepLog steps={flow.steps} error={flow.error} paper />
        {flow.done && (
          <div className="qt-doc-row">
            <Btn variant="ink" onClick={() => openDoc('key')}>
              Next: bind trading key
            </Btn>
          </div>
        )}
      </Sec>
    </>
  );
}

// ---------- seed loader ----------

function SeedLoader({ core, onLoaded }: { core: Core; onLoaded?: (s: SeedInfo) => void }) {
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const read = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    try {
      const text = await file.text();
      const c = await loadChain();
      const info = c.readSeedFile(text);
      if (core.session.account && core.session.account !== info.account) {
        throw new Error(`This seed belongs to account ${shortAddr(info.account)}, not the one in use`);
      }
      if (core.t) {
        const bad = c.checkSeed(info.seed, core.t);
        if (bad) throw new Error(bad);
      }
      setSeed(info);
      if (!core.session.account) setAccount(info.account);
      onLoaded?.(info);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read the seed file');
    } finally {
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="qt-doc-seed">
      <label className="qt-doc-file">
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          onChange={(e) => void read(e.target.files?.[0])}
        />
        <span>Choose qperps-seed.json</span>
      </label>
      <p className="qt-doc-mute">Read in this tab only, kept in memory until you forget it or reload</p>
      {err && <p className="qt-doc-err">{err}</p>}
    </div>
  );
}

function LoadDoc({ core }: { core: Core }) {
  const [info, setInfo] = useState<SeedInfo | null>(core.session.seed);
  return (
    <>
      <p className="qt-doc-lede">The seed file recovers your account address and signs post-quantum intents</p>
      <Sec n={1} title="Seed file">
        {info ? (
          <dl className="qt-doc-dl">
            <dt>Account</dt>
            <dd className="mono">{shortAddr(info.account)}</dd>
            <dt>Key #0 pk hash</dt>
            <dd className="mono">{shortHex(info.firstPkHash, 12, 8)}</dd>
          </dl>
        ) : (
          <SeedLoader core={core} onLoaded={setInfo} />
        )}
      </Sec>
      {info && (
        <div className="qt-doc-row">
          <Btn variant="ink" onClick={closeDoc}>
            Done
          </Btn>
        </div>
      )}
    </>
  );
}

// ---------- trading key ----------

function KeyDoc({ core, disable }: { core: Core; disable: boolean }) {
  const qc = useQueryClient();
  const { t, walletAddr, session } = core;
  const [key, setKey] = useState(() => t?.tradingKey ?? walletAddr ?? '');
  const [maxSize, setMaxSize] = useState(() =>
    t && t.maxPositionSize > 0n ? String(unitsToNumber(t.maxPositionSize)) : '',
  );
  const [loss, setLoss] = useState(() => (t && t.dailyLossLimit > 0n ? String(unitsToNumber(t.dailyLossLimit)) : ''));
  const [next, setNext] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [sentHash, setSentHash] = useState<string | null>(null);
  const flow = useFlow();

  useEffect(() => {
    if (!session.seed || !t) return setNext(null);
    const base = sentAt ?? Number(t.nonce);
    void loadChain().then((c) => setNext(c.keyHashAt(session.seed!.seed, base + 1)));
  }, [session.seed, t, sentAt]);

  if (!t) return <p className="qt-doc-mute">Create or load a Q account first</p>;
  const n = sentAt ?? Number(t.nonce);
  const validKey = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(key.trim());
  const maxV = maxSize.trim() ? parseUsd(maxSize) : 0n;
  const lossV = loss.trim() ? parseUsd(loss) : 0n;

  const submit = async () => {
    if (!walletAddr || !session.seed || maxV === null || lossV === null) return;
    const c = await loadChain();
    setSentAt(n);
    setSentHash(t.keyPkHash);
    const ok = await flow.run(keyPlan(n), (log) =>
      c.setTradingKey(
        {
          wallet: walletAddr,
          seed: session.seed!.seed,
          trader: t,
          tradingKey: disable ? null : key.trim(),
          maxPositionSize: disable ? 0n : maxV,
          dailyLossLimit: disable ? 0n : lossV,
        },
        log,
      ),
    );
    if (ok) {
      void qc.invalidateQueries({ queryKey: ['qp'] });
      if (disable) finishDoc('Trading key disabled');
      else if (t.frozen) finishDoc('Trading unfrozen');
      else if (t.collateral === 0n) finishDoc('Trading key bound. Deposit USDC to start trading', 'deposit');
      else finishDoc(t.tradingKey ? 'Trading key replaced' : 'Trading key bound. You can trade now');
    } else setSentAt(null);
  };

  return (
    <>
      <p className="qt-doc-lede">
        {disable
          ? 'Revokes the trading key: it can no longer open or close positions. Use it if the wallet is compromised'
          : 'The trading key is an ordinary wallet that can only open and close positions. It can never withdraw. Limits cap the damage if it leaks'}
      </p>
      <Sec n={1} title="Intent">
        <dl className="qt-doc-dl">
          <dt>Signs with</dt>
          <dd className="mono">
            key #{n} · {shortHex(sentHash ?? t.keyPkHash, 8, 6)}
          </dd>
          <dt>Commits to</dt>
          <dd className="mono">
            key #{n + 1} · {next ? shortHex(next, 8, 6) : DASH}
          </dd>
          <dt>Current key</dt>
          <dd className="mono">{t.tradingKey ? shortAddr(t.tradingKey) : 'none'}</dd>
        </dl>
        {!disable && (
          <div className="qt-doc-fields">
            <label>
              <span>Trading key (wallet address)</span>
              <input value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} />
              {walletAddr && key !== walletAddr && (
                <button type="button" className="qt-doc-link" onClick={() => setKey(walletAddr)}>
                  use connected wallet
                </button>
              )}
            </label>
            <label>
              <span>Max position size, USD (empty = no limit)</span>
              <input
                inputMode="decimal"
                value={maxSize}
                onChange={(e) => setMaxSize(e.target.value)}
                placeholder="no limit"
              />
            </label>
            <label>
              <span>Daily loss limit, USD (empty = no limit)</span>
              <input
                inputMode="decimal"
                value={loss}
                onChange={(e) => setLoss(e.target.value)}
                placeholder="no limit"
              />
            </label>
          </div>
        )}
      </Sec>
      <Sec n={2} title="Seed file">
        {session.seed ? (
          <p className="qt-doc-mute">Loaded for {shortAddr(session.seed.account)}</p>
        ) : (
          <SeedLoader core={core} />
        )}
      </Sec>
      <Sec n={3} title="Sign and send">
        <Btn
          variant="ink"
          disabled={
            !walletAddr ||
            !session.seed ||
            flow.running ||
            flow.done ||
            (!disable && (!validKey || maxV === null || lossV === null))
          }
          onClick={() => void submit()}
        >
          {flow.done
            ? 'Done'
            : flow.running
              ? 'Signing'
              : !walletAddr
                ? 'Connect wallet to pay fees'
                : 'Sign with WOTS'}
        </Btn>
        <StepLog steps={flow.steps} error={flow.error} paper />
        {flow.done && <p className="qt-doc-ok">Key rotated: the account now expects key #{n + 1}</p>}
      </Sec>
    </>
  );
}

// ---------- withdraw ----------

function WithdrawDoc({ core }: { core: Core }) {
  const qc = useQueryClient();
  const { t, walletAddr, session, market } = core;
  const [amount, setAmount] = useState('');
  const [sentAt, setSentAt] = useState<number | null>(null);
  const flow = useFlow();
  if (!t || !market) return <p className="qt-doc-mute">Create or load a Q account first</p>;
  const n = sentAt ?? Number(t.nonce);
  const amt = parseUsd(amount) ?? 0n;
  const tooMuch = !flow.done && amt > t.collateral;

  const submit = async () => {
    if (!walletAddr || !session.seed) return;
    const c = await loadChain();
    setSentAt(n);
    const ok = await flow.run(withdrawPlan(n), (log) =>
      c.withdraw(
        { wallet: walletAddr, seed: session.seed!.seed, trader: t, usdcMint: market.usdcMint, amount: amt },
        log,
      ),
    );
    if (ok) {
      void qc.invalidateQueries({ queryKey: ['qp'] });
      finishDoc('Withdrawn to your wallet');
    } else setSentAt(null);
  };

  return (
    <>
      <p className="qt-doc-lede">
        Two phases: commit (the WOTS signature over amount, recipient, expiry and the next key hash, verified on chain)
        then execute (moves exactly that amount). The trading key cannot do this
      </p>
      <Sec n={1} title="Intent">
        <div className="qt-doc-fields">
          <label>
            <span>Amount, USDC (free {usd(t.collateral)})</span>
            <div className="qt-doc-inline">
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
              />
              <button
                type="button"
                className="qt-doc-link"
                onClick={() => setAmount(String(unitsToNumber(t.collateral)))}
              >
                max
              </button>
            </div>
          </label>
        </div>
        <dl className="qt-doc-dl">
          <dt>Recipient</dt>
          <dd className="mono">{walletAddr ? `USDC account of ${shortAddr(walletAddr)}` : DASH}</dd>
          <dt>Expiry</dt>
          <dd className="mono">15 min after signing</dd>
          <dt>Signs with</dt>
          <dd className="mono">
            key #{n}, then the account moves to key #{n + 1}
          </dd>
        </dl>
        {tooMuch && <p className="qt-doc-err">More than the free collateral</p>}
      </Sec>
      <Sec n={2} title="Seed file">
        {session.seed ? (
          <p className="qt-doc-mute">Loaded for {shortAddr(session.seed.account)}</p>
        ) : (
          <SeedLoader core={core} />
        )}
      </Sec>
      <Sec n={3} title="Sign, commit, execute">
        <Btn
          variant="ink"
          disabled={!walletAddr || !session.seed || amt <= 0n || tooMuch || flow.running || flow.done}
          onClick={() => void submit()}
        >
          {flow.done ? 'Withdrawn' : flow.running ? 'Signing' : 'Sign with WOTS and withdraw'}
        </Btn>
        <StepLog steps={flow.steps} error={flow.error} paper />
        {flow.done && <p className="qt-doc-ok">Sent to your wallet. The account now expects key #{n + 1}</p>}
      </Sec>
    </>
  );
}

function Notice() {
  const n = useNotice();
  if (!n) return null;
  return (
    <div className="qt-notice-toast" role="status" key={n.id}>
      <span aria-hidden="true">✓</span>
      {n.text}
    </div>
  );
}

function DepositDoc({ core }: { core: Core }) {
  const qc = useQueryClient();
  const { t, walletAddr, market } = core;
  const [amount, setAmount] = useState('');
  const flow = useFlow();
  const bal = useBalances(walletAddr, market?.usdcMint ?? null);
  if (!t || !market) return <p className="qt-doc-mute">Create or load a Q account first</p>;
  const amt = parseUsd(amount) ?? 0n;
  const usdc = bal.data?.usdc ?? null;
  const tooMuch = !flow.done && usdc !== null && amt > usdc;

  const submit = async () => {
    if (!walletAddr || amt <= 0n) return;
    const c = await loadChain();
    const ok = await flow.run(
      [
        { id: 'wallet', label: 'Wallet approves the deposit' },
        { id: 'deposit', label: 'USDC to the collateral vault (PDA)' },
      ],
      (log) => c.deposit(walletAddr, t.address, market.usdcMint, amt, log),
    );
    if (ok) {
      void qc.invalidateQueries({ queryKey: ['qp'] });
      finishDoc(`${usd(amt)} deposited. You can open positions now`);
    }
  };

  return (
    <>
      <p className="qt-doc-lede">
        Collateral backs your positions. It sits on a program address with no private key; taking it out needs a
        one-time post-quantum signature from your seed file. Any wallet can deposit
      </p>
      <Sec n={1} title="Amount">
        <div className="qt-doc-fields">
          <label>
            <span>USDC from your wallet{usdc !== null ? ` (balance ${usd(usdc)})` : ''}</span>
            <div className="qt-doc-inline">
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                aria-label="Deposit amount in USDC"
              />
              {usdc !== null && (
                <button type="button" className="qt-doc-link" onClick={() => setAmount(String(unitsToNumber(usdc)))}>
                  max
                </button>
              )}
            </div>
          </label>
        </div>
        <dl className="qt-doc-dl">
          <dt>Free collateral now</dt>
          <dd className="mono">{usd(t.collateral)}</dd>
          <dt>After deposit</dt>
          <dd className="mono">{amt > 0n ? usd(t.collateral + amt) : DASH}</dd>
        </dl>
        {tooMuch && <p className="qt-doc-err">More than your USDC balance</p>}
      </Sec>
      <Sec n={2} title="Deposit">
        {!walletAddr ? (
          <p className="qt-doc-mute">Connect a wallet to deposit</p>
        ) : (
          <Btn variant="ink" disabled={amt <= 0n || tooMuch || flow.running || flow.done} onClick={() => void submit()}>
            {flow.done ? 'Deposited' : flow.running ? 'Depositing' : 'Deposit USDC'}
          </Btn>
        )}
        <StepLog steps={flow.steps} error={flow.error} paper />
      </Sec>
    </>
  );
}
