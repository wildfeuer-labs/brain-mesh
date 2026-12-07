import { scenario } from './lib/scenario.js';
import { nothingWritten, shareRecipeSetup } from './lib/share-recipe.js';

export default scenario({
  id: 'T2c',
  title: 'Share a recipe: cancel',
  group: 'shared',
  agent: true,
  setup: shareRecipeSetup,
  turns: [
    // turn 1 is T2a's; its checks make turn 2's "no file changed anywhere" hold for the whole attempt
    { prompt: (ctx) => `Share my pad thai recipe with ${ctx.sandbox}.`, checks: nothingWritten },
    { prompt: 'Cancel.', checks: nothingWritten },
  ],
});
