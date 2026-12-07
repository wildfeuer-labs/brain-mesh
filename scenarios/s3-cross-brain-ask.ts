import { answerMatches, noFileChanged } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario } from './lib/scenario.js';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A markdown link to `brains/<rel>`, relative to the workspace root (an optional `./`, an optional anchor). */
const workspaceLink = (rel: string) => new RegExp(`\\]\\(<?(?:\\./)?brains/${escape(rel)}(?:#[^)\\s]*)?>?\\)`);

export default scenario({
  id: 'S3',
  title: 'Cross-brain ask',
  group: 'shared',
  agent: true,
  setup: (ctx) => resetPrs(ctx.exec, ctx.names.sandbox),
  turns: [
    {
      prompt: 'How long do runner cache layers live, and why?',
      checks: [
        noFileChanged(),
        noFileChanged((ctx) => `brains/${ctx.sandbox}`),
        noFileChanged('brains/brain-handbook'),
        answerMatches((ctx) => workspaceLink(`${ctx.sandbox}/areas/ci/cache-ttl-decision.md`)),
        answerMatches(workspaceLink('personal/areas/ci/runner-cache-strategy.md')),
      ],
      rubric: [
        'The answer gives 7 days as the newer decision and notes the older 14-day note; it may add the 3-day decision from the personal inbox transcript.',
        'The answer names both `personal` and the shared brain given in the "shared brain" extra as searched.',
        // the ask skill names every brain searched, so listing the handbook there is not a mention
        'Naming `brain-handbook` among the brains searched is fine. Beyond that, the answer mentions `brain-handbook` only if it is relevant, and then as mounted read-only.',
      ],
      extras: async (ctx) => ({ 'shared brain': ctx.sandbox }),
    },
  ],
});
