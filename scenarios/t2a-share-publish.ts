import { exists, prs } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { nothingWritten, shareRecipeSetup } from './lib/share-recipe.js';
import { VAR_ATTEMPT_START } from './lib/workspace.js';

export default scenario({
  id: 'T2a',
  title: 'Share a recipe: publish the type with the note',
  group: 'shared',
  agent: true,
  setup: shareRecipeSetup,
  turns: [
    {
      prompt: (ctx) => `Share my pad thai recipe with ${ctx.sandbox}.`,
      checks: nothingWritten,
      rubric: [
        'The answer says the shared brain given in the "shared brain" extra has no `recipe` type.',
        'The answer offers exactly three choices: publish the type with the note in one PR, map the note to a type the brain has, or cancel.',
      ],
      extras: async (ctx) => ({ 'shared brain': ctx.sandbox }),
    },
    {
      prompt: 'Publish the type with the note, and open the PR.',
      checks: [
        prs((ctx) => ctx.names.sandbox, (ctx) => ({ state: 'open', createdAfterVar: VAR_ATTEMPT_START, headPrefix: `mesh/${ctx.login}/` }), {
          count: 1,
          // the type, its template, the note and a regenerated list (notes/README.md or an area's README.md)
          files: [/^types\/recipe\.yaml$/, /^types\/recipe\.md$/, /(^|\/)pad-thai\.md$/, /(^|\/)README\.md$/],
        }),
        // sharing copies: the personal note is still there
        exists('brains/personal/notes/pad-thai.md'),
      ],
    },
  ],
});
