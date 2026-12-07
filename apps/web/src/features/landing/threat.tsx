import { useMemo, useState } from 'react';
import { Button, CornerMarks, MonoLabel } from '../../components/index.js';
import { randomHex, useScramble } from './scramble.js';
import { SectionHead } from './section-head.js';

function WalletFig() {
  const pub = useMemo(() => randomHex(32), []);
  const sk = useMemo(() => randomHex(32), []);
  const [run, setRun] = useState(false);
  const cracked = useScramble(sk, run, 1400);
  return (
    <figure className="fig" style={{ margin: 0 }}>
      <CornerMarks />
      <div className="fig-cap">
        <MonoLabel index="Fig. 2a">Ordinary Solana wallet</MonoLabel>
        <MonoLabel>Ed25519</MonoLabel>
      </div>
      <div className="fig-row">
        <MonoLabel>Public key</MonoLabel>
        <span className="v">{pub}</span>
      </div>
      <div className="fig-row">
        <MonoLabel>Visible to</MonoLabel>
        <span>Everyone, forever, on-chain</span>
      </div>
      <div className="fig-row">
        <MonoLabel>Private key</MonoLabel>
        <span className="v" data-tone={run ? 'bad' : undefined}>
          {run ? cracked : 'hidden, for now'}
        </span>
      </div>
      <Button variant="ink" onClick={() => setRun((r) => !r)} arrow={run ? '↺' : '→'}>
        {run ? 'Reset' : "Run Shor's algorithm"}
      </Button>
      <figcaption className="foot-note">
        Illustration with random bytes. On a large quantum computer Shor derives the private key from the public one
      </figcaption>
    </figure>
  );
}

function VaultFig() {
  const [run, setRun] = useState(false);
  const msg = useScramble('nothing to compute: this address has no private key', run, 900);
  return (
    <figure className="fig" style={{ margin: 0 }}>
      <CornerMarks />
      <div className="fig-cap">
        <MonoLabel index="Fig. 2b">Q-Perps account</MonoLabel>
        <MonoLabel>PDA</MonoLabel>
      </div>
      <div className="fig-row">
        <MonoLabel>Address</MonoLabel>
        <span className="v">derived from seeds "account" + hash of your first WOTS key</span>
      </div>
      <div className="fig-row">
        <MonoLabel>Curve point</MonoLabel>
        <span>None. Program addresses sit off the Ed25519 curve by design</span>
      </div>
      <div className="fig-row">
        <MonoLabel>Private key</MonoLabel>
        <span className="v" data-tone={run ? 'ok' : undefined}>
          {run ? msg : 'does not exist'}
        </span>
      </div>
      <Button variant="ink" onClick={() => setRun((r) => !r)} arrow={run ? '↺' : '→'}>
        {run ? 'Reset' : "Run Shor's algorithm"}
      </Button>
      <figcaption className="foot-note">
        Only the program can move funds from here, and it asks for a hash-based signature
      </figcaption>
    </figure>
  );
}

export function Threat() {
  return (
    <section id="threat" className="sec paper" data-tone="paper">
      <div className="wrap">
        <SectionHead
          no="§2"
          label="The threat"
          title="Every public key is a lock on display"
          lede="Solana wallets sign with Ed25519. The public key sits on-chain for anyone to copy, and Shor's algorithm turns it into the private key once quantum hardware is large enough. Funds that wait in such wallets wait for that day"
        />
        <div className="threat-grid">
          <WalletFig />
          <VaultFig />
        </div>
        <div className="threat-facts">
          <div className="fact">
            <MonoLabel index="01">Shor</MonoLabel>
            <b>Ed25519 falls</b>
            <p>Elliptic-curve keys reduce to a discrete log, which Shor solves in polynomial time</p>
          </div>
          <div className="fact">
            <MonoLabel index="02">Grover</MonoLabel>
            <b>SHA-256 holds</b>
            <p>Grover only halves hash security to 128 bits. WOTS signatures rest on SHA-256 alone</p>
          </div>
          <div className="fact">
            <MonoLabel index="03">Timeline</MonoLabel>
            <b>March 31 2027</b>
            <p>Solana targets post-quantum protection by this date. Q-Perps keeps margin keyless today</p>
          </div>
        </div>
      </div>
    </section>
  );
}
