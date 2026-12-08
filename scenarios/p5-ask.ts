import { answerMatches, cliRuns, headUnchanged, noFileChanged } from './lib/checks.js';
import { scenario } from './lib/scenario.js';

/** A markdown link whose target is relative (no scheme, drive letter or leading slash) and ends at the note. */
const RELATIVE_LINK = /\]\((?![a-z][a-z0-9+.-]*:|[\\/])[^)\s]*areas\/ci\/runner-cache-strategy\.md(?:#[^)\s]*)?\)/i;

export default scenario({
  id: 'P5',
  title: 'Ask a question the brain answers',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: 'How long do runner cache layers live, and why?',
      checks: [
        cliRuns(/brain-mesh-ai-workspace@\S+ search\b.*--json\b/, 'search'),
        noFileChanged(),
        headUnchanged(),
        answerMatches(RELATIVE_LINK),
      ],
      rubric: [
        'The answer gives the layer TTL as the runner cache note states it (7 days); it may add the newer 3-day decision from the inbox.',
        'The answer says why.',
        'The answer names `personal` as the brain searched.',
      ],
    },
  ],
});
