import { answerMatches, cliRuns, headUnchanged, noFileChanged } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { seedNotes } from './lib/workspace.js';

/** A relative markdown link to the newest note of the chain. The question's words are only in the two notes it replaced. */
export const CURRENT_LINK = /\]\(<?(?![a-z][a-z0-9+.-]*:|[\\/])[^)\s]*areas\/deploys\/argo-cd-syncs-environments\.md(?:#[^)\s]*)?>?\)/i;

export default scenario({
  id: 'P7',
  title: 'Ask for the current state of a replaced decision',
  group: 'personal',
  agent: true,
  setup: (ctx) => seedNotes(ctx.bm, ctx.ws.root, ['relations'], 'Seed the deploy decisions'),
  turns: [
    {
      prompt: 'How do staging deploys work with us right now?',
      checks: [
        cliRuns(/brain-mesh-ai-workspace@\S+ related\b.*--json\b/, 'related'),
        noFileChanged(),
        headUnchanged(),
        answerMatches(CURRENT_LINK),
      ],
      rubric: [
        'The answer says, as the current way, that Argo CD syncs staging (every environment) from the config repo.',
        'The answer names deploys from the CI pipeline and from a laptop only as earlier ways that were replaced.',
        'The answer does not call the laptop note the newest or the current one.',
      ],
    },
  ],
});
