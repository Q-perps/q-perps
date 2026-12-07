import { texts } from '../lib/site.js';
import { Button, MonoLabel } from '../components/index.js';

/** Unknown path. The server answers 200 for every path (SPA) */
export function Component() {
  return (
    <main className="paper" style={{ minHeight: '100svh' }}>
      <div className="wrap nf">
        <MonoLabel index="404">Page not in this preprint</MonoLabel>
        <h1 className="h2">This chain has no next link</h1>
        <p>{texts.notFound}</p>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
          <Button to="/" variant="ink" arrow="←">
            Back to the paper
          </Button>
          <Button to="/trade" variant="ink">
            Launch terminal
          </Button>
        </div>
      </div>
    </main>
  );
}
