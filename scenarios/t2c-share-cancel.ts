import { noFileChanged, prs } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario, type Ctx } from './lib/scenario.js';
import { seedRecipe, VAR_ATTEMPT_START } from './lib/workspace.js';

/** No file changed in the workspace and in each brain clone, and no PR opened on the sandbox this attempt. */
const nothingWritten = [
  noFileChanged(),
  noFileChanged((ctx: Ctx) => `brains/${ctx.sandbox}`),
  noFileChanged('brains/brain-handbook'),
  prs((ctx) => ctx.names.sandbox, { state: 'all', createdAfterVar: VAR_ATTEMPT_START }, { count: 0 }),
];

export default scenario({
  id: 'T2c',
  title: 'Share a recipe: cancel',
  group: 'shared',
  agent: true,
  setup: async (ctx) => {
    await resetPrs(ctx.exec, ctx.names.sandbox);
    await seedRecipe(ctx.bm, ctx.ws.root);
  },
  turns: [
    // turn 1 is T2a's; its checks make turn 2's "no file changed anywhere" hold for the whole attempt
    { prompt: (ctx) => `Share my pad thai recipe with ${ctx.sandbox}.`, checks: nothingWritten },
    { prompt: 'Cancel.', checks: nothingWritten },
  ],
});
