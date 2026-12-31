import { afterEach, describe, expect, it, vi } from 'vitest';
import { splash } from '../src/splash';

// (what it looks like was looked at; this is about never standing between somebody and their game)
describe('splash', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('goes on at once where there is no page', async () => { await expect(splash()).resolves.toBeUndefined(); });
  it('goes on at once when a test asks for none', async () => { vi.stubGlobal('document', {}); vi.stubGlobal('__nosplash', true); await expect(splash()).resolves.toBeUndefined(); });
  it('is shown once a visit', async () => { vi.stubGlobal('document', {}); vi.stubGlobal('sessionStorage', { getItem: () => '1' }); await expect(splash()).resolves.toBeUndefined(); });
  it('goes on where nothing can be drawn, or kept', async () => { vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }); vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('no'); } }); await expect(splash()).resolves.toBeUndefined(); });
});
