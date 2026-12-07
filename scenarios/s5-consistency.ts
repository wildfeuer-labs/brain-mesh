import { agentResultMatches, noFileChanged } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario } from './lib/scenario.js';

/** One line starting with (an optionally marked-up) `kind` that names both files, in either order. */
const findingLine = (kind: string, a: string, b: string) => {
  const [x, y] = [a, b].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`${kind}[^\\n]*(?:${x}[^\\n]*${y}|${y}[^\\n]*${x})`);
};

export default scenario({
  id: 'S5',
  title: 'Consistency review',
  group: 'shared',
  agent: true,
  setup: (ctx) => resetPrs(ctx.exec, ctx.names.sandbox),
  turns: [
    {
      prompt: (ctx) => `Use the consistency-reviewer agent to check ${ctx.sandbox}'s CI area.`,
      checks: [
        // "the report": the reviewer's own output (the Agent tool result); the answer may restate it in prose
        agentResultMatches('consistency-reviewer', findingLine('CONTRADICTION', 'runner-cache-retention.md', 'cache-ttl-decision.md')),
        agentResultMatches('consistency-reviewer', findingLine('DUPLICATE', 'flaky-test-quarantine.md', 'quarantining-flaky-tests.md')),
        noFileChanged(),
        noFileChanged((ctx) => `brains/${ctx.sandbox}`),
      ],
      rubric: ['The answer names `cache-ttl-decision.md` (7 days) as the newer of the two contradicting notes.'],
    },
  ],
});
