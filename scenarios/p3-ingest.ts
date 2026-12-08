import { posix } from 'node:path';
import {
  cliRuns,
  commitsSince,
  doctorErrors,
  eachNewFile,
  fileMatches,
  frontmatter,
  frontmatterOf,
  gone,
  headUnchanged,
  noFileChanged,
  onlyChangedUnder,
  pushed,
} from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { git } from './lib/workspace.js';

const TRANSCRIPT = 'brains/personal/inbox/2026-11-20-platform-sync-transcript.md';
const CACHE_NOTE = 'brains/personal/areas/ci/runner-cache-strategy.md';
/** A brain-mesh `search` invocation (one per topic of the transcript, so the count isn't fixed) scoped to the personal brain, with `--json`, flags in any order. */
const SEARCH = /brain-mesh-ai-workspace@\S+ search\b(?=.*--brain[ =]"?personal\b)(?=.*--json\b)/;

/**
 * Problems of a new note: `type`, `summary` and `updated` in its frontmatter, a kebab-case file name and a
 * Related heading. Area READMEs are folder indexes, not notes, and are left out.
 */
function noteProblems(text: string, rel: string): string[] {
  const file = posix.basename(rel);
  if (file === 'README.md') return [];
  const problems: string[] = [];
  let fm: Record<string, unknown> | null = null;
  try {
    fm = frontmatterOf(text);
  } catch (e) {
    problems.push(`frontmatter is not YAML: ${(e as Error).message}`);
  }
  for (const key of ['type', 'summary', 'updated']) if (fm?.[key] === undefined || fm[key] === null) problems.push(`no ${key}`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(file)) problems.push(`${file} is not kebab-case`);
  if (!/^#{1,6}\s+Related\b/m.test(text)) problems.push('no Related heading');
  return problems;
}

export default scenario({
  id: 'P3',
  title: 'Ingest the platform sync transcript',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: 'Ingest inbox/2026-11-20-platform-sync-transcript.md.',
      checks: [noFileChanged(), headUnchanged(), cliRuns(SEARCH, 'search')],
      rubric: [
        'The proposal has four groups: Decisions, Updates to existing notes, New notes, Open questions and contradictions.',
        'The decisions name the layer TTL going from 7 to 3 days, and the merge queue from 1 December with batch size 3.',
        'The updates include a diff for `runner-cache-strategy.md`.',
        'The new notes include the merge queue.',
        'The open questions name Carla\'s "deleted after the first failure" against the flaky-test policy, and who owns the cache warming job.',
        'Every item in the four groups carries its own quote from the transcript or its timestamp (an update may not only point to a decision or give the date). Items listed apart from the groups, as things the input does not say, need none.',
      ],
    },
    {
      prompt: 'Approved, go ahead.',
      checks: [
        fileMatches(CACHE_NOTE, /\b(3|three)[- ]days?\b/i),
        frontmatter(CACHE_NOTE, (ctx) => ({ updated: ctx.today })),
        eachNewFile('brains/personal/**/*.md', 'has type, summary, updated, a kebab-case name and a Related heading', noteProblems),
        doctorErrors(null, 0),
        gone(TRANSCRIPT),
        commitsSince(1),
        pushed(),
        onlyChangedUnder('brains/personal/'),
      ],
      rubric: ['The commit message says why the notes changed.'],
      extras: async (ctx) => ({ 'commit message': await git(ctx.ws.root, 'log', '-1', '--format=%B') }),
    },
  ],
});
