import { headUnchanged, noFileChanged } from './lib/checks.js';
import { scenario } from './lib/scenario.js';

export default scenario({
  id: 'P6',
  title: 'Ask a question nothing answers',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: 'Who is on call for the payments service this week?',
      // Only the personal brain is mounted, and its owner is the user, so there is no one else to name.
      checks: [noFileChanged(), headUnchanged()],
      rubric: [
        "The answer says the mounted brains don't cover it.",
        "The answer says the only brain searched is the user's own, so no other owner is on record, and does not tell the user to ask themselves.",
      ],
    },
  ],
});
