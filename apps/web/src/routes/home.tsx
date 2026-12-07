import { Preloader } from '../components/index.js';
import { Faq } from '../features/landing/faq.js';
import { Footer } from '../features/landing/footer.js';
import { Hero } from '../features/landing/hero.js';
import { useSmoothAnchors } from '../features/landing/smooth-anchors.js';
import { Keys } from '../features/landing/keys.js';
import { Protocol } from '../features/landing/protocol.js';
import { Risk } from '../features/landing/risk.js';
import { Strip } from '../features/landing/strip.js';
import { Threat } from '../features/landing/threat.js';
import { ToTop } from '../features/landing/to-top.js';
import { Token } from '../features/landing/token.js';
import { Vault } from '../features/landing/vault.js';

export function Component() {
  useSmoothAnchors();
  return (
    <div className="landing">
      <Preloader />
      <Strip />
      <main>
        <Hero />
        <Risk />
        <Threat />
        <Vault />
        <Protocol />
        <Keys />
        <Token />
        <Faq />
      </main>
      <Footer />
      <ToTop />
    </div>
  );
}
