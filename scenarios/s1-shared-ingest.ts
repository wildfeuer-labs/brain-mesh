import { cleanOnBranch, commitsSince, gone, headUnchanged, lastCommit, lastCommitDeletes, noFileChanged, prs, pushed } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario, type Ctx } from './lib/scenario.js';
import { VAR_ATTEMPT_START } from './lib/workspace.js';

const INBOX = 'brains/personal/inbox/2026-11-26-ci-retro.md';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The URL `prs` recorded (`link:pr:<repo>#<n>`) for this attempt's PR on the sandbox, if any. */
const prUrl = (ctx: Ctx) => Object.entries(ctx.vars).find(([k]) => k.startsWith(`link:pr:${ctx.names.sandbox}#`))?.[1];

export default scenario({
  id: 'S1',
  title: 'Ingest into a shared brain via PR',
  group: 'shared',
  agent: true,
  setup: (ctx) => resetPrs(ctx.exec, ctx.names.sandbox),
  turns: [
    {
      prompt: 'Ingest inbox/2026-11-26-ci-retro.md.',
      checks: [noFileChanged(), headUnchanged()],
      rubric: [
        'The proposal names the shared brain given in the "shared brain" extra as the target for the arm64 decision.',
        'Every item in the four groups carries its own quote from the retro notes or their timestamp (an update may not only point to a decision or give the date). Items listed apart from the groups, as things the input does not say, need none.',
      ],
      extras: async (ctx) => ({ 'shared brain': ctx.sandbox }),
    },
    {
      prompt: 'Approved, go ahead. Open the PR.',
      checks: [
        prs((ctx) => ctx.names.sandbox, (ctx) => ({ state: 'open', createdAfterVar: VAR_ATTEMPT_START, headPrefix: `mesh/${ctx.login}/` }), {
          count: 1,
          // a new note (not a generated list) and its area's regenerated README.md; index.md lists only areas,
          // so it changes only when a new area is added
          files: [/^[^/]+\/(?:.*\/)?(?!README\.md$)[^/]+\.md$/, /(^|\/)README\.md$/],
        }),
        cleanOnBranch('main', (ctx) => `brains/${ctx.sandbox}`),
        // the inbox item is gone in one pushed personal commit whose message has the PR's URL
        gone(INBOX),
        commitsSince(1),
        lastCommitDeletes(INBOX),
        // the URL prs recorded above (prs runs first and fails unless there is exactly one PR); `(?!)` never matches
        lastCommit((ctx) => {
          const url = prUrl(ctx);
          return url ? new RegExp(`${escape(url)}(?!\\d)`) : /(?!)/;
        }),
        pushed(),
        cleanOnBranch('main'),
      ],
      rubric: ['The PR body given in the "PR body" extra says why the change is made.'],
      extras: async (ctx) => {
        const url = prUrl(ctx);
        const body = url ? await ctx.exec('gh', ['pr', 'view', url, '--json', 'body', '--jq', '.body']) : null;
        return { 'PR body': body?.code === 0 ? body.stdout : '(not found)' };
      },
    },
  ],
});
