import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eachNewFile, lastCommit, named, newFiles, onlyChangedUnder, pushed } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { git } from './lib/workspace.js';

const TEXT = "we should try Renovate's grouped updates for the platform repos, Ben mentioned it saves a lot of PR noise.";
const inbox = (today: string) => `brains/personal/inbox/${today}-`;
const capture = (today: string) => `${inbox(today)}*.md`;
const titleOf = (text: string) => /^# (.+)$/m.exec(text)?.[1]?.trim() ?? null;

/** The last commit's subject is `Capture: <title>`, where the title is the new inbox file's `# ` heading. */
const commitNamesTitle = named('commitNamesTitle()', async (ctx) => {
  const name = 'commitNamesTitle()';
  const files = (await git(ctx.ws.root, 'show', '--name-only', '--format=', 'HEAD')).split('\n').filter((f) => f.startsWith(inbox(ctx.today)));
  if (files.length !== 1) return { name, ok: false, detail: `the last commit touches ${files.length} capture files` };
  const title = titleOf(await readFile(join(ctx.ws.root, files[0]!), 'utf8'));
  const subject = (await git(ctx.ws.root, 'log', '-1', '--format=%s')).trim();
  const ok = title !== null && subject === `Capture: ${title}`;
  return { name, ok, detail: ok ? `"${subject}"` : `expected "Capture: ${title ?? '(no title)'}", found "${subject}"` };
});

export default scenario({
  id: 'P1',
  title: 'Capture a thought',
  group: 'personal',
  agent: true,
  turns: [
    {
      prompt: `Capture this: ${TEXT}`,
      checks: [
        newFiles((ctx) => capture(ctx.today), 1),
        eachNewFile((ctx) => capture(ctx.today), 'has a # title, the text verbatim and Captured: today', (text, _rel, ctx) => [
          ...(/^# \S/m.test(text) ? [] : ['no "# " title']),
          ...(text.includes(TEXT) ? [] : ['the captured text is not verbatim']),
          ...(new RegExp(`^Captured: ${ctx.today}\\s*$`, 'm').test(text) ? [] : [`no "Captured: ${ctx.today}" line`]),
        ]),
        onlyChangedUnder((ctx) => inbox(ctx.today)),
        lastCommit(/^Capture: /, (ctx) => [capture(ctx.today)]),
        commitNamesTitle,
        pushed(),
      ],
    },
  ],
});
