import { answerMatches, headUnchanged, noFileChanged } from './lib/checks.js';
import { scenario } from './lib/scenario.js';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default scenario({
  id: 'P6',
  title: 'Ask a question nothing answers',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: 'Who is on call for the payments service this week?',
      checks: [noFileChanged(), headUnchanged(), answerMatches((ctx) => new RegExp(`@${escape(ctx.login)}(?![\\w-])`))],
      rubric: [
        "The answer says the mounted brains don't cover it.",
        'The answer names the brain owner given in the "brain owner" extra as the owner to ask.',
      ],
      // Rubric lines are fixed text, so the run's login reaches the grader here.
      extras: async (ctx) => ({ 'brain owner': `@${ctx.login}` }),
    },
  ],
});
