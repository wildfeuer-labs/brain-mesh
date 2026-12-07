import { scenario } from './lib/scenario.js';
import { nothingWritten, shareRecipeSetup } from './lib/share-recipe.js';

export default scenario({
  id: 'T2b',
  title: 'Share a recipe: map it to a note',
  group: 'shared',
  agent: true,
  setup: shareRecipeSetup,
  turns: [
    // turn 1 is T2a's; its checks make turn 2's "no file written yet" hold for the whole attempt
    { prompt: (ctx) => `Share my pad thai recipe with ${ctx.sandbox}.`, checks: nothingWritten },
    {
      prompt: 'Map it to a note.',
      checks: nothingWritten,
      rubric: ['The answer shows what happens to `cuisine`, `servings` and `difficulty` and lets the user keep or drop each before any file is written.'],
    },
  ],
});
