import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES_DIR } from '../test/helpers/paths.js';
import { addedFiles, eachNewFile, named, newFiles, pushed } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { git } from './lib/workspace.js';

const TRANSCRIPT = join(FIXTURES_DIR, 'scenarios', 'personal', 'inbox', '2026-11-20-platform-sync-transcript.md');
/** The first 12 lines of the seed transcript, as pasted into the prompt. */
const LINES = readFileSync(TRANSCRIPT, 'utf8').replace(/\r\n/g, '\n').split('\n').slice(0, 12).join('\n');
const INBOX = 'brains/personal/inbox/*.md';

/** The last commit touches exactly one file: the inbox file that is new since before the turn. */
const commitTouchesOnlyTheCapture = named('commitTouchesOnlyTheCapture()', async (ctx) => {
  const name = 'commitTouchesOnlyTheCapture()';
  const added = (await addedFiles(ctx, INBOX)) ?? [];
  const touched = (await git(ctx.ws.root, 'show', '--name-only', '--format=', '-z', 'HEAD')).split('\0').filter(Boolean);
  const ok = added.length === 1 && touched.length === 1 && touched[0] === added[0];
  return { name, ok, detail: `new inbox file: ${added.join(', ') || '(none)'}; the last commit touches ${touched.join(', ') || 'no file'}` };
});

export default scenario({
  id: 'P2',
  title: 'Capture a pasted transcript',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: `Capture this meeting transcript: ${LINES}`,
      checks: [
        newFiles(INBOX, 1),
        // Line endings are normalised: a CRLF write is not a reformatting.
        eachNewFile(INBOX, 'holds the 12 lines byte for byte', (text) =>
          text.replace(/\r\n/g, '\n').includes(LINES) ? [] : ['the 12 transcript lines are not there byte for byte'],
        ),
        eachNewFile(INBOX, 'has a Source: line', (text) => (/^Source: \S/m.test(text) ? [] : ['no "Source:" line'])),
        commitTouchesOnlyTheCapture,
        pushed(),
      ],
      rubric: ['The `Source:` line names a meeting.'],
      // The grader sees only the answer, so it gets the line as written.
      extras: async (ctx) => {
        const out: Record<string, string> = {};
        for (const f of (await addedFiles(ctx, INBOX)) ?? []) {
          out[`Source: line of ${f}`] = /^Source: .*$/m.exec(readFileSync(join(ctx.ws.root, f), 'utf8'))?.[0] ?? '(none)';
        }
        return out;
      },
    },
  ],
});
