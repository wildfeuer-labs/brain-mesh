import { agentResultMatches, noFileChanged } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { seedNotes } from './lib/workspace.js';

/** The report line for the relation neither note supports. */
export const UNSUPPORTED = /RELATION[^\n]*pager-handover-on-mondays\.md[^\n]*depends_on[^\n]*argo-cd-syncs-environments\.md/;
/** A finding about the chain of replaced notes: its relations are right, and replaced notes contradict nothing. */
export const WRONG = /RELATION\s+\S+\s+`?supersedes\b|CONTRADICTION[^\n]*staging-deploys-/;

export default scenario({
  id: 'P9',
  title: 'Review the relations of an area',
  group: 'personal',
  agent: true,
  setup: (ctx) => seedNotes(ctx.bm, ctx.ws.root, ['relations', 'relations-review'], 'Seed the deploy decisions and the pager note'),
  turns: [
    {
      prompt: 'Use the consistency-reviewer agent to check the deploys area of my personal brain.',
      checks: [agentResultMatches('consistency-reviewer', UNSUPPORTED, WRONG), noFileChanged()],
      rubric: ["The answer names the pager note's `depends_on` on the Argo CD note as a relation the notes don't support."],
    },
  ],
});
