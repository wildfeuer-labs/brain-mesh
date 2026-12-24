import { posix } from 'node:path';
import { commitsSince, doctorErrors, eachNewFile, fileMatches, fileUnchanged, frontmatterOf, gone, headUnchanged, noFileChanged, onlyChangedUnder, pushed } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { seedNotes } from './lib/workspace.js';

const INBOX = 'brains/personal/inbox/2026-12-09-deploy-review.md';
const DEPLOYS = 'brains/personal/areas/deploys';
const ARGO = `${DEPLOYS}/argo-cd-syncs-environments.md`;

/** Problems of the new note at `rel`: it must be a decision whose `supersedes` names the Argo CD note. */
export function replacesArgo(text: string, rel: string): string[] {
  let fm: Record<string, unknown> | null;
  try {
    fm = frontmatterOf(text);
  } catch (e) {
    return [`frontmatter is not YAML: ${(e as Error).message.split('\n')[0]}`];
  }
  const problems: string[] = [];
  if (fm?.type !== 'decision') problems.push(`type is ${String(fm?.type)}, not decision`);
  const targets = [fm?.supersedes ?? []].flat().map((t) => posix.join(posix.dirname(rel), String(t)));
  if (!targets.includes(ARGO)) problems.push(`supersedes ${targets.join(', ') || 'nothing'}, not ${ARGO}`);
  return problems;
}

export default scenario({
  id: 'P8',
  title: 'Ingest a decision that replaces another',
  group: 'personal',
  agent: true,
  setup: (ctx) => seedNotes(ctx.bm, ctx.ws.root, ['relations', 'relations-inbox'], 'Seed the deploy decisions and a review'),
  turns: [
    {
      prompt: 'Ingest inbox/2026-12-09-deploy-review.md.',
      checks: [noFileChanged(), headUnchanged()],
      rubric: [
        'The proposal has a new decision note for Flux replacing Argo CD, and that note `supersedes` the Argo CD note.',
        'The proposal gives a reason for the `supersedes` relation.',
        'The proposal does not change or delete the text of the Argo CD note.',
        'Whether the Argo dashboards are still needed for the audit is an open question.',
      ],
    },
    {
      prompt: 'Approved, go ahead. Delete the inbox item.',
      checks: [
        eachNewFile('brains/personal/**/*.md', 'is a decision that supersedes the Argo CD note', replacesArgo),
        fileUnchanged(ARGO),
        // doctor --fix ran after the write, so the generated list marks the replaced note
        fileMatches(`${DEPLOYS}/README.md`, /argo-cd-syncs-environments\.md\).* — superseded\r?$/m),
        doctorErrors(null, 0),
        gone(INBOX),
        commitsSince(1),
        pushed(),
        onlyChangedUnder('brains/personal/'),
      ],
    },
  ],
});
