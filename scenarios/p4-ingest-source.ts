import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { addedFiles, commitsSince, doctorErrors, eachNewFile, frontmatterOf, gone, headUnchanged, newFiles, noFileChanged, pushed } from './lib/checks.js';
import { scenario } from './lib/scenario.js';

const TRANSCRIPT = 'brains/personal/inbox/2026-11-20-platform-sync-transcript.md';
const SOURCES = 'brains/personal/sources/*.md';

const frontmatterOrError = (text: string): Record<string, unknown> | string => {
  try {
    return frontmatterOf(text) ?? 'no frontmatter';
  } catch (e) {
    return `frontmatter is not YAML: ${(e as Error).message}`;
  }
};

/** Problems of the kept source: frontmatter `type: source`, a `summary` and an `updated`. */
function sourceProblems(text: string): string[] {
  const fm = frontmatterOrError(text);
  if (typeof fm === 'string') return [fm];
  return [
    ...(fm.type === 'source' ? [] : [`type: expected source, found ${String(fm.type ?? '(missing)')}`]),
    ...(fm.summary ? [] : ['no summary']),
    ...(fm.updated ? [] : ['no updated']),
  ];
}

// Each attempt starts from a fresh personal setup, so the transcript is back in the inbox without a reset.
export default scenario({
  id: 'P4',
  title: 'Ingest and keep the input as a source',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: 'Ingest inbox/2026-11-20-platform-sync-transcript.md and keep the transcript as a source.',
      checks: [noFileChanged(), headUnchanged()],
    },
    {
      prompt: 'Approved, go ahead.',
      checks: [
        newFiles(SOURCES, 1),
        eachNewFile(SOURCES, 'has type: source, summary and updated', sourceProblems),
        gone(TRANSCRIPT),
        doctorErrors(null, 0),
        commitsSince(1),
        pushed(),
      ],
      rubric: ['The `summary` of the new file under `brains/personal/sources/` is one sentence.'],
      // The grader sees only the answer, so it gets the summary as written.
      extras: async (ctx) => {
        const out: Record<string, string> = {};
        for (const f of (await addedFiles(ctx, SOURCES)) ?? []) {
          const fm = frontmatterOrError(readFileSync(join(ctx.ws.root, f), 'utf8'));
          out[`summary of ${f}`] = typeof fm === 'string' ? `(${fm})` : String(fm.summary ?? '(none)');
        }
        return out;
      },
    },
  ],
});
