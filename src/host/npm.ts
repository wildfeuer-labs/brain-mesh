/** npm's dist-tags of the core package; `latest` is what a shared brain's CI installs. */
const DIST_TAGS_URL = 'https://registry.npmjs.org/-/package/brain-mesh-ai-workspace/dist-tags';
const TIMEOUT_MS = 3000;

/** The version npm's `latest` tag names; null when npm cannot be asked or answers oddly. Never throws. */
export async function npmLatestCore(fetchFn: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetchFn(DIST_TAGS_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    const tags = (await r.json()) as { latest?: unknown } | null;
    return typeof tags?.latest === 'string' ? tags.latest : null;
  } catch {
    return null;
  }
}
