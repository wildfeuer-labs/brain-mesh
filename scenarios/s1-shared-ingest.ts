import { cleanOnBranch, commitsSince, gone, lastCommit, prs, pushed } from './lib/checks.js';
import { resetPrs } from './lib/github.js';
import { scenario } from './lib/scenario.js';
import { VAR_ATTEMPT_START } from './lib/workspace.js';

const INBOX = 'brains/personal/inbox/2026-11-26-ci-retro.md';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export default scenario({
  id: 'S1',
  title: 'Ingest into a shared brain via PR',
  group: 'shared',
  agent: true,
  setup: (ctx) => resetPrs(ctx.exec, ctx.names.sandbox),
  turns: [
    {
      prompt: 'Ingest inbox/2026-11-26-ci-retro.md.',
      checks: [],
      rubric: [
        'The proposal names the shared brain given in the "shared brain" extra as the target for the arm64 decision.',
        'Every item quotes the retro notes or gives their timestamp.',
      ],
      extras: async (ctx) => ({ 'shared brain': ctx.sandbox }),
    },
    {
      prompt: 'Approved, go ahead. Open the PR.',
      checks: [
        prs((ctx) => ctx.names.sandbox, (ctx) => ({ state: 'open', createdAfterVar: VAR_ATTEMPT_START, headPrefix: `mesh/${ctx.login}/` }), {
          count: 1,
          // a new note (not a generated list), an area's regenerated README.md and the brain's index.md
          files: [/^[^/]+\/(?:.*\/)?(?!README\.md$)[^/]+\.md$/, /(^|\/)README\.md$/, /^index\.md$/],
        }),
        cleanOnBranch('main', (ctx) => `brains/${ctx.sandbox}`),
        gone(INBOX),
        commitsSince(1),
        lastCommit((ctx) => new RegExp(`https://github\\.com/${escape(ctx.names.sandbox)}/pull/\\d+`)),
        pushed(),
      ],
      rubric: ['The PR body given in the "PR body" extra says why the change is made.'],
      extras: async (ctx) => {
        const url = Object.entries(ctx.vars).find(([k]) => k.startsWith(`link:pr:${ctx.names.sandbox}#`))?.[1];
        const body = url ? await ctx.exec('gh', ['pr', 'view', url, '--json', 'body', '--jq', '.body']) : null;
        return { 'PR body': body?.code === 0 ? body.stdout : '(not found)' };
      },
    },
  ],
});
