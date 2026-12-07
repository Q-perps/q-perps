import { Button, MonoLabel, XLink } from '../../components/index.js';
import { EXPLORER_URL, HACKATHON, TWITTER_URL } from './config.js';
import { Emblem } from './emblem.js';

export function Footer() {
  return (
    <footer className="foot vault" data-tone="vault">
      <div className="wrap">
        <div className="foot-cta">
          <p className="h2" style={{ maxWidth: '12ch' }}>
            Trade from a vault with no keys
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <XLink url={TWITTER_URL} />
            <Button to="/trade" variant="acid">
              Launch terminal
            </Button>
          </div>
        </div>
        <p className="foot-word" aria-hidden="true">
          Q-Perps
        </p>
        <div className="foot-bar">
          <span style={{ display: 'inline-flex', gap: '0.6rem', alignItems: 'center' }}>
            <Emblem size={18} />
            <MonoLabel>Q-Perps · {HACKATHON}</MonoLabel>
          </span>
          <nav className="foot-links mono-label" aria-label="Footer">
            <a href="#protocol">Protocol</a>
            <a href="#risk">Risk</a>
            <a href={EXPLORER_URL} target="_blank" rel="noopener noreferrer">
              Program ↗
            </a>
            <a href="https://pyth.network/price-feeds/crypto-sol-usd" target="_blank" rel="noopener noreferrer">
              Pyth feed ↗
            </a>
          </nav>
          <MonoLabel>Not financial advice</MonoLabel>
        </div>
      </div>
    </footer>
  );
}
