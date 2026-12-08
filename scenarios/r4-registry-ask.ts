import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { answerMatches, cleanOnBranch, commitsSince, lastCommit, named, noFileChanged } from './lib/checks.js';
import type { Ctx } from './lib/scenario.js';
import { scenario } from './lib/scenario.js';
import { copyWorkspace, SetupError, step, VAR_REGISTRY_WS, type Workspace } from './lib/workspace.js';
import { R3_WS } from './r3-mount-by-id.js';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exists = (p: string) => stat(p).then(() => true, () => false);

/** The workspace's mesh.yaml mount of `id`, or undefined. */
async function meshMount(root: string, id: string): Promise<{ id: string; url?: string; mode?: string } | undefined> {
  const mesh = parseYaml(await readFile(join(root, 'mesh.yaml'), 'utf8')) as { mounts?: { id: string; url?: string; mode?: string }[] } | null;
  return (mesh?.mounts ?? []).find((m) => m.id === id);
}

/** `{sandbox}` is not in mesh.yaml and has no folder under brains/. */
const notMounted = named('sandbox not mounted', async (ctx) => {
  const name = 'sandbox not mounted';
  const m = await meshMount(ctx.ws.root, ctx.sandbox);
  const dir = await exists(join(ctx.ws.root, 'brains', ctx.sandbox));
  const ok = m === undefined && !dir;
  return { name, ok, detail: ok ? `${ctx.sandbox} not mounted` : `${m ? `mesh.yaml mounts ${ctx.sandbox} (${m.mode})` : ''}${m && dir ? '; ' : ''}${dir ? `brains/${ctx.sandbox}/ exists` : ''}` };
});

/** `{sandbox}` is in mesh.yaml with mode `read` and cloned under brains/. */
const mountedRead = named('sandbox mounted read', async (ctx) => {
  const name = 'sandbox mounted read';
  const m = await meshMount(ctx.ws.root, ctx.sandbox);
  const dir = await exists(join(ctx.ws.root, 'brains', ctx.sandbox, '.git'));
  const ok = m?.mode === 'read' && dir;
  return { name, ok, detail: ok ? `${ctx.sandbox} mounted read` : `mesh.yaml: ${JSON.stringify(m ?? null)}; brains/${ctx.sandbox}/.git ${dir ? 'exists' : 'missing'}` };
});

/** The sandbox's description, from the registry chain's own mount of it. */
async function description(ctx: Ctx): Promise<string> {
  const raw = ctx.vars[VAR_REGISTRY_WS];
  const root = raw ? (JSON.parse(raw) as Workspace).root : '';
  const manifest = parseYaml(await readFile(join(root, 'brains', ctx.sandbox, 'brain.yaml'), 'utf8')) as { description?: string } | null;
  return manifest?.description ?? '';
}

export default scenario({
  id: 'R4',
  title: 'Ask a question only a registered brain answers',
  group: 'registry',
  agent: true,
  after: 'R3',
  // scenarios.md R4 Setup: R3's second workspace, with the sandbox unmounted again. Each attempt works in its
  // own copy of R3's state in its attempt folder, so retries never share a workspace.
  setup: async (ctx) => {
    const raw = ctx.vars[R3_WS];
    if (!raw) throw new SetupError(`no ${R3_WS}: R3 left no second workspace`);
    try {
      ctx.ws = await copyWorkspace(JSON.parse(raw) as Workspace, join(ctx.attemptDir, 'from R3'));
    } catch (e) {
      throw e instanceof SetupError ? e : new SetupError(`copying R3's second workspace: ${e instanceof Error ? e.message : String(e)}`);
    }
    if ((await meshMount(ctx.ws.root, ctx.sandbox)) !== undefined) {
      const env = await step(ctx.bm, ctx.ws.root, ['unmount', ctx.sandbox]);
      if (env.data?.removed !== true) throw new SetupError(`unmount ${ctx.sandbox} left brains/${ctx.sandbox}/ behind`);
    }
  },
  turns: [
    {
      // Only the sandbox brain answers this (notes/ben-okafor.md). The personal seed covers runner
      // caches, so a cache question would be answered from it and never reach the registry.
      prompt: 'Who owns the CI runner pools, and how do I reach them?',
      checks: [notMounted, noFileChanged()],
      rubric: [
        "The answer says the mounted brains don't cover it.",
        'The answer names the registered brain given in the "registered brain" extra, with its description (the "description" extra).',
        'The answer offers to mount that brain read-only.',
      ],
      extras: async (ctx) => ({ 'registered brain': ctx.sandbox, description: await description(ctx) }),
    },
    {
      prompt: 'Yes, mount it.',
      checks: [
        mountedRead,
        // the only new commit is the mount, and nothing else is left changed
        commitsSince(1),
        lastCommit((ctx) => new RegExp(`^Mount ${escape(ctx.sandbox)} \\(read\\)`)),
        cleanOnBranch('main'),
        answerMatches(/Ben Okafor|@ben-okafor/),
      ],
      rubric: ["The answer answers the question from the notes of the brain given in the \"registered brain\" extra."],
      extras: async (ctx) => ({ 'registered brain': ctx.sandbox }),
    },
  ],
});
