import { Component, type ReactNode } from 'react';
import { texts } from '../lib/site.js';

interface Props {
  children: ReactNode;
}
interface State {
  failed: boolean;
}

/** Top-level boundary above the providers (R1): a crash outside any route still shows a way out. */
export class RootErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? (
      <main className="hero" role="alert">
        <p>{texts.error}</p>
        <button type="button" className="btn" onClick={() => location.reload()}>
          {texts.retry}
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
