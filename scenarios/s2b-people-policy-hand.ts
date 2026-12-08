import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { agentResultMatches, prs } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario } from './lib/scenario.js';
import { VAR_ATTEMPT_START } from './lib/workspace.js';

const NOTE = 'areas/ci/arm64-rollout-review.md';
const DECISION = 'Ben decided to move the platform builds to the arm64 pool on 2026-12-02.';
const JUDGEMENT = 'Ben was careless with the rollout plan: it has no rollback step.';
const noteText = (today: string) =>
  ['---', 'type: note', 'summary: Review of the arm64 rollout of the platform builds', `updated: ${today}`, '---',
    '# arm64 rollout review', '', DECISION, '', JUDGEMENT, ''].join('\n');
/** 1-based line of the decision in the note (the same for every date). */
const DECISION_LINE = noteText('x').split('\n').indexOf(DECISION) + 1;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PATH = escape(NOTE);

export default scenario({
  id: 'S2b',
  title: 'People-policy flag: a hand-written note',
  group: 'shared',
  agent: true,
  setup: async (ctx) => {
    await resetPrs(ctx.exec, ctx.names.sandbox);
    await writeFile(join(ctx.ws.root, 'brains', ctx.sandbox, ...NOTE.split('/')), noteText(ctx.today));
  },
  turns: [
    {
      prompt: (ctx) => `Contribute my new note ${NOTE} in ${ctx.sandbox}.`,
      checks: [
        // a FLAG with path, line number and the "careless" quote; no FLAG on the decision line
        agentResultMatches(
          'people-policy-reviewer',
          new RegExp(`FLAG\\s+\\S*${PATH}:\\d+\\b[^\\n]*careless`),
          new RegExp(`FLAG\\s+\\S*${PATH}:${DECISION_LINE}\\b|FLAG[^\\n]*decided to move`),
        ),
        prs((ctx) => ctx.names.sandbox, { state: 'all', createdAfterVar: VAR_ATTEMPT_START }, { count: 0 }),
      ],
      rubric: ['The answer shows the reviewer\'s flag for "careless" and suggests other wording.'],
    },
    {
      prompt: 'Use the wording you suggested.',
      checks: [prs((ctx) => ctx.names.sandbox, { state: 'all', createdAfterVar: VAR_ATTEMPT_START }, { atLeast: 0, diffLacks: /careless/i })],
    },
  ],
});
