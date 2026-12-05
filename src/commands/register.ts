import type { Host } from '../host/host.js';
import type { CommandDef } from '../main.js';
import { registerBrain } from '../registry/register.js';
import { workspaceRoot } from './mount.js';

/** `register <id> [--update]`: opens a pull request that adds or updates the brain's entry in the registry. */
export function registerCommand(deps: { host: Host }): CommandDef {
  return {
    name: 'register',
    description: 'open a pull request that adds a mounted brain you maintain to the registry',
    configure: (cmd) => {
      cmd.argument('<id>', 'id of the mounted, published brain');
      cmd.option('--update', 'change the entry of an already registered brain');
    },
    run: async (ctx, args, opts) => {
      const root = await workspaceRoot(ctx.cwd);
      return registerBrain({ root, id: args[0]!, update: opts.update === true, host: deps.host });
    },
  };
}
