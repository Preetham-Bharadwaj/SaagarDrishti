import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { TILES } from '@/components/map/basemaps';

/** What the browser is told a page may load. A rule too strict breaks the map without a word. */
async function rules(): Promise<Record<string, string>> {
  vi.resetModules();
  const { default: config } = await import('../next.config');
  const all = (await config.headers!())[0]!.headers;
  const policy = all.find(({ key }) => key === 'Content-Security-Policy')!.value;
  return Object.fromEntries(
    policy.split('; ').map((rule) => [rule.split(' ')[0]!, rule.split(' ').slice(1).join(' ')]),
  );
}

describe('content rules of the website', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('lets in every map picture the app draws, and no other site', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const allowed = (await rules())['img-src']!;
    const sources = [
      ...Object.values(TILES).map(({ url }) => url),
      readFileSync(resolve(process.cwd(), 'src/components/map/SeaPicture.tsx'), 'utf8'),
    ].flatMap((text) => text.match(/https:\/\/[^/"'`$]+(?=\/[^"'`]*\{z\})/g) ?? []);
    expect(new Set(sources).size).toBeGreaterThanOrEqual(3);
    for (const site of sources) expect(allowed).toContain(site);
    expect(allowed).not.toContain('*');
  });

  it('runs scripts and sends data only here and to the sign-in page', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_API_URL', '');
    const said = await rules();
    expect(said['script-src']).toBe("'self' 'unsafe-inline' https://accounts.google.com");
    expect(said['connect-src']).toBe("'self' https://accounts.google.com");
    expect(said['object-src']).toBe("'none'");
    expect(said['frame-ancestors']).toBe("'none'");
  });

  it('leaves the development server its tools', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(await rules()).toEqual({ 'frame-ancestors': "'none'" });
  });
});
