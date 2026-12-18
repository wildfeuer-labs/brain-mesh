/**
 * execa options for an npx run with its own npm cache. Windows treats env names case-insensitively, so a
 * runner's `NPM_CONFIG_CACHE` next to our `npm_config_cache` leaves npm free to pick either; GitHub's Windows
 * images point it at the shared `C:\npm\cache`, where parallel npx installs race (TAR_ENTRY_ERROR). Every
 * spelling of the keys we set is dropped first, so ours is the only one, and `extendEnv: false` stops execa
 * from merging `process.env` back in, which would bring the dropped keys back.
 */
export function npxOptions(cache: string, base: NodeJS.ProcessEnv = process.env): { env: NodeJS.ProcessEnv; extendEnv: false } {
  const ours: Record<string, string> = { npm_config_cache: cache, npm_config_update_notifier: 'false' };
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (!(k.toLowerCase() in ours)) env[k] = v;
  }
  return { env: { ...env, ...ours }, extendEnv: false };
}
