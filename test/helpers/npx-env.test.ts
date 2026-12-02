import { describe, expect, it } from 'vitest';
import { npxEnv } from './npx-env.js';

describe('npxEnv', () => {
  it('drops every spelling of the npm cache key, so only ours is passed on', () => {
    const env = npxEnv('/tmp/own cache', { NPM_CONFIG_CACHE: 'C:\\npm\\cache', Npm_Config_Update_Notifier: 'true', PATH: '/bin' });
    expect(env).toEqual({ PATH: '/bin', npm_config_cache: '/tmp/own cache', npm_config_update_notifier: 'false' });
  });
});
