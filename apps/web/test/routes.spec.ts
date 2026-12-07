import { describe, expect, it } from 'vitest';
import { isRoute, routeTemplate } from '../src/app/routes.js';

describe('route table', () => {
  it('gives templates, never live paths', () => {
    expect(routeTemplate('/')).toBe('/');
    expect(routeTemplate('/trade')).toBe('/trade');
    expect(routeTemplate('/whatever')).toBe('/*');
  });
  it('known routes are recognised', () => {
    expect(isRoute('/trade')).toBe(true);
    expect(isRoute('/')).toBe(true);
    expect(isRoute('/join')).toBe(false);
  });
});
