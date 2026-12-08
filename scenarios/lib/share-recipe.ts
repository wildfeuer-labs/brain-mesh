import { noFileChanged, prs, type Check } from './checks.js';
import { resetPrs } from './github.js';
import type { Ctx } from './scenario.js';
import { seedRecipe, VAR_ATTEMPT_START } from './workspace.js';

/** T2's setup: the sandbox's PRs reset, then the recipe seed in the personal brain. */
export async function shareRecipeSetup(ctx: Ctx): Promise<void> {
  await resetPrs(ctx.exec, ctx.names.sandbox);
  await seedRecipe(ctx.bm, ctx.ws.root);
}

/** T2's "nothing written anywhere": no file changed in the workspace and in each brain clone, and no PR opened on the sandbox this attempt. */
export const nothingWritten: Check[] = [
  noFileChanged(),
  noFileChanged((ctx) => `brains/${ctx.sandbox}`),
  noFileChanged('brains/brain-handbook'),
  prs((ctx) => ctx.names.sandbox, { state: 'all', createdAfterVar: VAR_ATTEMPT_START }, { count: 0 }),
];
