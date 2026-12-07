import { texts } from '../lib/site.js';
import { useNavigate, useRevalidator } from 'react-router';

/** Error element of the route tree (R1). */
export function RouteError() {
  const revalidator = useRevalidator();
  const navigate = useNavigate();
  return (
    <main className="hero" role="alert">
      <p>{texts.error}</p>
      <div className="row">
        <button type="button" className="btn" onClick={() => void revalidator.revalidate()}>
          {texts.retry}
        </button>
        <button type="button" className="btn btn-quiet" onClick={() => void navigate('/')}>
          Home
        </button>
      </div>
    </main>
  );
}
