import { describe, expect, it } from 'vitest';
import { npmLatestCore } from '../../../src/host/npm.js';

const answer = (status: number, body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe('npmLatestCore', () => {
  it('returns the latest tag', async () => {
    expect(await npmLatestCore(answer(200, { latest: '0.5.1', next: '0.6.0-alpha.0' }))).toBe('0.5.1');
  });

  it('is null for an HTTP error, a missing tag, a non-string tag or a failed request', async () => {
    expect(await npmLatestCore(answer(404, { error: 'Not found' }))).toBeNull();
    expect(await npmLatestCore(answer(200, { next: '0.6.0' }))).toBeNull();
    expect(await npmLatestCore(answer(200, { latest: 5 }))).toBeNull();
    expect(await npmLatestCore(answer(200, null))).toBeNull();
    expect(await npmLatestCore((async () => Promise.reject(new TypeError('fetch failed'))) as typeof fetch)).toBeNull();
  });
});
