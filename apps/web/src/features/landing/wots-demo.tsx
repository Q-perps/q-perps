import {
  deriveKey,
  digits,
  generateSeed,
  pkHashAt,
  recoverPkHash,
  sign,
  toHex,
  verifyHashCount,
  withdrawIntentHash,
  WOTS_LEN,
  WOTS_SIG_LEN,
  WOTS_W,
} from '@qperps/wots';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, CornerMarks, MonoLabel } from '../../components/index.js';
import { PROGRAM_ID } from './config.js';

// A real WOTS round in the browser: the same @qperps/wots code the client uses and the program mirrors.
// Nothing is sent: the "commit" and "execute" lines describe what the two transactions would carry.

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}
const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const short = (b: Uint8Array, n = 8) => `0x${toHex(b).slice(0, n)}…${toHex(b).slice(-4)}`;
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

type Kind = 'cmd' | 'dim' | 'ok' | 'bad' | 'text';
interface Line {
  k: Kind;
  t: string;
}
interface Run {
  id: number;
  d: number[];
  tampered: number | null;
  ok: boolean;
}

const STEP_MS = 34;
const CHAIN_MS = 14;

export default function WotsDemo() {
  const programId = useMemo(() => b58decode(PROGRAM_ID), []);
  const seed = useMemo(() => generateSeed(), []);
  const account = useMemo(() => rnd(32), []);
  const [nonce, setNonce] = useState(0);
  const stored = useMemo(() => pkHashAt(seed, nonce), [seed, nonce]);
  const [lines, setLines] = useState<Line[]>([
    { k: 'dim', t: '# a real WOTS signature, computed in this tab. no network, no wallet' },
    { k: 'dim', t: `# account key #0 · pk_hash ${short(pkHashAt(seed, 0))}` },
  ]);
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef<{ sig: Uint8Array; h: Uint8Array; nonce: number } | null>(null);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));

  const go = useCallback(
    (mode: 'sign' | 'tamper' | 'replay') => {
      if (busy) return;
      setBusy(true);
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let sig: Uint8Array;
      let h: Uint8Array;
      let usedNonce = nonce;
      const out: Line[] = [];
      if (mode === 'replay' && last.current) {
        ({ sig, h } = last.current);
        usedNonce = last.current.nonce;
        out.push({ k: 'cmd', t: `$ qperps withdraw --replay   # resend the signature of key #${usedNonce}` });
      } else {
        const key = deriveKey(seed, nonce);
        const next = pkHashAt(seed, nonce + 1);
        h = withdrawIntentHash({
          programId,
          target: account,
          nonce: BigInt(nonce),
          amount: 250_000_000n,
          recipient: rnd(32),
          expiry: BigInt(Math.floor(Date.now() / 1000) + 600),
          nextPkHash: next,
        });
        sig = sign(key, h);
        out.push(
          { k: 'cmd', t: `$ qperps withdraw 250 USDC --key ${nonce}` },
          {
            k: 'dim',
            t: `intent  sha256(WITHDRAW_V1 | program | account | nonce ${nonce} | amount | to | expiry | next_pk)`,
          },
          { k: 'text', t: `        = ${short(h, 16)}` },
          { k: 'dim', t: `sign    ${WOTS_LEN} chains × 32 B = ${sig.length} B, key #${nonce} never leaves the device` },
        );
        if (mode === 'tamper') {
          sig = sig.slice();
          const at = (Math.random() * WOTS_SIG_LEN) | 0;
          sig[at] = (sig[at] ?? 0) ^ 0x01;
          out.push({ k: 'bad', t: `tamper  flip 1 bit at byte ${at} (chain ${Math.floor(at / 32)})` });
        }
      }
      const d = digits(h);
      // the program checks the nonce first: a replayed key is rejected before any hashing
      if (mode === 'replay' && usedNonce !== nonce) {
        out.push(
          { k: 'cmd', t: 'tx 1/2  commit' },
          {
            k: 'bad',
            t: `reject  signature is for key #${usedNonce}, account expects key #${nonce}. spent keys stay spent`,
          },
        );
        setLines((l) => [...l, ...out].slice(-26));
        setRun(null);
        setBusy(false);
        return;
      }
      const recovered = recoverPkHash(sig, h);
      const ok = eq(recovered, stored);
      let badChain: number | null = null;
      if (!ok && mode === 'tamper') {
        const key = deriveKey(seed, nonce);
        const good = sign(key, h);
        for (let i = 0; i < WOTS_LEN; i++)
          if (!eq(good.subarray(i * 32, i * 32 + 32), sig.subarray(i * 32, i * 32 + 32))) badChain = i;
      }
      out.push(
        { k: 'cmd', t: `tx 1/2  commit   → signature buffer (${sig.length} B)` },
        { k: 'dim', t: `verify  ${verifyHashCount(h)} sha256 steps to finish the chains, then hash the ends` },
      );
      setLines((l) => [...l, ...out].slice(-26));
      setRun({ id: Date.now(), d, tampered: badChain, ok });
      const total = reduce ? 50 : (WOTS_LEN - 1) * CHAIN_MS + (WOTS_W - 1) * STEP_MS + 250;
      later(total, () => {
        const tail: Line[] = ok
          ? [
              { k: 'ok', t: `pk_hash ${short(recovered)} = stored ${short(stored)}  valid` },
              { k: 'cmd', t: 'tx 2/2  execute  → pays exactly this intent, nothing else' },
              { k: 'ok', t: `rotate  key #${nonce} spent · account now expects key #${nonce + 1}` },
            ]
          : [
              { k: 'bad', t: `pk_hash ${short(recovered)} ≠ stored ${short(stored)}` },
              { k: 'bad', t: 'reject  commit fails, nothing moves, key stays unused' },
            ];
        setLines((l) => [...l, ...tail].slice(-26));
        if (ok) {
          last.current = { sig, h, nonce };
          setNonce((n) => n + 1);
        }
        setBusy(false);
      });
    },
    [busy, nonce, seed, programId, account, stored],
  );

  // grid: column = chain, row = link 0..15. signer walks to d, verifier walks from d to 15
  const cw = 10;
  const chh = 10;
  const gap = 2;
  const W = WOTS_LEN * (cw + gap);
  const H = WOTS_W * (chh + gap);

  return (
    <div className="proto">
      <div className="term">
        <CornerMarks />
        <div className="term-tabs mono-label">
          <span>withdraw.log</span>
          <span>key #{nonce}</span>
          <span>{busy ? 'verifying' : 'idle'}</span>
        </div>
        <div className="term-body" aria-live="polite">
          {lines.map((l, i) => (
            // Append-only log: the line number is the identity, lines are never reordered or removed
            // oxlint-disable-next-line react/no-array-index-key
            <div className="tl" data-kind={l.k} key={i}>
              <span>{i + 1}</span>
              <span>{l.t}</span>
            </div>
          ))}
          <div className="tl" data-kind="cursor">
            <span>{lines.length + 1}</span>
            <span>
              <span className="caret" />
            </span>
          </div>
        </div>
        <div className="term-actions">
          <Button variant="acid" onClick={() => go('sign')} disabled={busy}>
            Sign and verify
          </Button>
          <Button onClick={() => go('tamper')} disabled={busy}>
            Tamper one bit
          </Button>
          <Button onClick={() => go('replay')} disabled={busy || !last.current} arrow="↺">
            Replay spent key
          </Button>
        </div>
      </div>

      <figure className="chains" style={{ margin: 0 }}>
        <CornerMarks />
        <div className="chains-head">
          <MonoLabel index="Fig. 3">67 hash chains of one signature</MonoLabel>
          <MonoLabel>
            {run ? (busy ? 'verifier walking' : run.ok ? 'pk_hash matches' : 'mismatch') : 'waiting for a signature'}
          </MonoLabel>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Grid of 67 WOTS chains, 16 links each">
          {Array.from({ length: WOTS_LEN }, (_, i) => {
            const di = run?.d[i] ?? -1;
            const bad = run?.tampered === i;
            return Array.from({ length: WOTS_W }, (_, s) => {
              const x = i * (cw + gap);
              const y = (WOTS_W - 1 - s) * (chh + gap);
              if (!run)
                return (
                  <rect
                    key={`${i}-${s}`}
                    x={x}
                    y={y}
                    width={cw}
                    height={chh}
                    fill="none"
                    stroke="#2a2e34"
                    strokeWidth="1"
                  />
                );
              if (s < di)
                return <rect key={`${run.id}-${i}-${s}`} x={x} y={y} width={cw} height={chh} fill="#18211f" />;
              if (s === di)
                return (
                  <rect
                    key={`${run.id}-${i}-${s}`}
                    x={x}
                    y={y}
                    width={cw}
                    height={chh}
                    fill={bad ? 'var(--short)' : 'var(--fg)'}
                  />
                );
              const delay = i * CHAIN_MS + (s - di) * STEP_MS;
              return (
                <rect
                  key={`${run.id}-${i}-${s}`}
                  x={x}
                  y={y}
                  width={cw}
                  height={chh}
                  className="vcell"
                  fill={bad || (!run.ok && s === WOTS_W - 1) ? 'var(--short)' : 'var(--acid)'}
                  style={{ animationDelay: `${delay}ms` }}
                />
              );
            });
          })}
        </svg>
        <div className="chains-legend mono-label">
          <span>
            <i style={{ background: '#18211f' }} />
            signer hashed
          </span>
          <span>
            <i style={{ background: 'var(--fg)' }} />
            signature element
          </span>
          <span>
            <i style={{ background: 'var(--acid)' }} />
            verifier hashed to the end
          </span>
        </div>
        <figcaption className="foot-note">
          Each 4-bit digit of the intent hash picks how far the signer walks a chain. The verifier finishes every chain
          to link 15 and hashes the 67 ends: that must equal the pk_hash stored in your account
        </figcaption>
      </figure>
    </div>
  );
}
