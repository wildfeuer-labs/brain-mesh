import { execa } from 'execa';
import { describe, expect, it } from 'vitest';
import { npxOptions } from './npx-env.js';

describe('npxOptions', () => {
  it('drops every spelling of the npm cache key, so only ours is passed on', () => {
    const o = npxOptions('/tmp/own cache', { NPM_CONFIG_CACHE: 'C:\\npm\\cache', Npm_Config_Update_Notifier: 'true', PATH: '/bin' });
    expect(o.env).toEqual({ PATH: '/bin', npm_config_cache: '/tmp/own cache', npm_config_update_notifier: 'false' });
  });

  // execa merges process.env back in unless extendEnv is false, which brought the runner's NPM_CONFIG_CACHE back.
  it('a child process sees only our cache, even when the parent has another', async () => {
    const before = process.env.NPM_CONFIG_CACHE;
    process.env.NPM_CONFIG_CACHE = 'shared cache';
    try {
      const keys = `Object.entries(process.env).filter(([k]) => k.toLowerCase() === 'npm_config_cache').map(([, v]) => v)`;
      const r = await execa('node', ['-e', `console.log(JSON.stringify(${keys}))`], npxOptions('own cache'));
      expect(JSON.parse(r.stdout)).toEqual(['own cache']);
    } finally {
      if (before === undefined) delete process.env.NPM_CONFIG_CACHE;
      else process.env.NPM_CONFIG_CACHE = before;
    }
  });
});
