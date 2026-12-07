import { NavLink, type NavLinkProps } from 'react-router';
import { preloaders } from './routes.js';

/** A link that starts downloading the target page on hover or keyboard focus (`bundle-preload`). */
export function PreloadLink({ to, ...props }: NavLinkProps & { to: string }) {
  const warm = (): void => void preloaders[to]?.();
  return <NavLink to={to} onPointerEnter={warm} onFocus={warm} {...props} />;
}
