import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { cleanOnBranch, commitsSince, lastCommit, named, type Check } from './lib/checks.js';
import { grantTeam } from './lib/github.js';
import type { Ctx } from './lib/scenario.js';
import { scenario } from './lib/scenario.js';
import { copyWorkspace, doctorClean, git, SetupError, step, VAR_REGISTRY_WS, type Workspace } from './lib/workspace.js';
import { R3_WS } from './r3-mount-by-id.js';

/** `ctx.vars` key set once the linked brain is on GitHub, so a retry does not build it again. */
const R5_LINKED = 'run:r5Linked';
const LINKED_DESCRIPTION = 'Scratch shared brain for the release on-call; links to the sandbox brain.';

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exists = (p: string) => stat(p).then(() => true, () => false);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The linked brain's id: its repo name. */
const linkedId = (ctx: Ctx) => ctx.names.linked.split('/')[1]!;
const linkedUrl = (ctx: Ctx) => `https://github.com/${ctx.names.linked}.git`;

/** The registry chain's workspace, where R2 registered the sandbox and the sandbox is mounted. */
function chainRoot(ctx: Ctx): string {
  const raw = ctx.vars[VAR_REGISTRY_WS];
  if (!raw) throw new SetupError(`no ${VAR_REGISTRY_WS}: the registry chain has no workspace`);
  return (JSON.parse(raw) as Workspace).root;
}

/** The workspace's mesh.yaml mount of `id`, or undefined. */
async function meshMount(root: string, id: string): Promise<{ id: string; url?: string; mode?: string } | undefined> {
  const mesh = parseYaml(await readFile(join(root, 'mesh.yaml'), 'utf8')) as { mounts?: { id: string; url?: string; mode?: string }[] } | null;
  return (mesh?.mounts ?? []).find((m) => m.id === id);
}

/** `id` (the sandbox or the linked brain) is in mesh.yaml with mode `read` and cloned under brains/. */
const mountedRead = (label: string, idOf: (ctx: Ctx) => string): Check =>
  named(`${label} mounted read`, async (ctx) => {
    const name = `${label} mounted read`;
    const id = idOf(ctx);
    const m = await meshMount(ctx.ws.root, id);
    const dir = await exists(join(ctx.ws.root, 'brains', id, '.git'));
    const ok = m?.mode === 'read' && dir;
    return { name, ok, detail: ok ? `${id} mounted read` : `mesh.yaml: ${JSON.stringify(m ?? null)}; brains/${id}/.git ${dir ? 'exists' : 'missing'}` };
  });

/** The sandbox is not in mesh.yaml and has no folder under brains/. */
const sandboxNotMounted = named('sandbox not mounted', async (ctx) => {
  const name = 'sandbox not mounted';
  const m = await meshMount(ctx.ws.root, ctx.sandbox);
  const dir = await exists(join(ctx.ws.root, 'brains', ctx.sandbox));
  const ok = m === undefined && !dir;
  return { name, ok, detail: ok ? `${ctx.sandbox} not mounted` : `${m ? `mesh.yaml mounts ${ctx.sandbox} (${m.mode})` : ''}${m && dir ? '; ' : ''}${dir ? `brains/${ctx.sandbox}/ exists` : ''}` };
});

/** The sandbox's description, from the registry chain's own mount of it. */
async function sandboxDescription(ctx: Ctx): Promise<string> {
  const manifest = parseYaml(await readFile(join(chainRoot(ctx), 'brains', ctx.sandbox, 'brain.yaml'), 'utf8')) as { description?: string } | null;
  return manifest?.description ?? '';
}

/** The linking note's path in the linked brain. */
export const LINKING_NOTE = 'notes/escalate-stuck-release.md';

/** The linking note: it links into the sandbox brain (Ben Okafor's person note, seeded by publishSandbox). */
export const linkingNote = (sandbox: string) => `---
type: howto
summary: Page the CI runner owner when a release build is stuck on the runners
updated: 2026-12-11
---
# Escalate a stuck release build

1. Check the release workflow run for a runner or cache error.
2. If the runners are at fault, page the CI runner owner, [Ben Okafor](../../${sandbox}/notes/ben-okafor.md).
`;

/**
 * Once per run, in the registry chain's workspace: the scratch repo `brain-linked-<stamp>` (granted to the
 * sandbox writers), `brain new <url>`, a note linking into the sandbox, `doctor --fix` (which writes
 * `links_to: [<sandbox>]`), then a commit pushed straight to the brain's `main`. `commit` would open a PR
 * instead, so this uses git. The brain is not registered.
 */
async function buildLinked(ctx: Ctx): Promise<void> {
  const root = chainRoot(ctx);
  const id = linkedId(ctx);
  const dir = join(root, 'brains', id);
  await ctx.scratch.create(ctx.names.linked, 'private');
  await grantTeam(ctx.exec, ctx.names.linked);
  await step(ctx.bm, root, ['brain', 'new', linkedUrl(ctx), '--description', LINKED_DESCRIPTION]);
  await mkdir(join(dir, 'notes'), { recursive: true });
  await writeFile(join(dir, ...LINKING_NOTE.split('/')), linkingNote(ctx.sandbox));
  await doctorClean(ctx.bm, root, id);
  const manifest = parseYaml(await readFile(join(dir, 'brain.yaml'), 'utf8')) as { links_to?: string[] } | null;
  if (!manifest?.links_to?.includes(ctx.sandbox)) {
    throw new SetupError(`doctor --fix left links_to ${JSON.stringify(manifest?.links_to ?? null)} in ${id}, expected ${ctx.sandbox}`);
  }
  await git(dir, 'add', '-A');
  await git(dir, 'commit', '-q', '-m', `Link ${ctx.sandbox}`);
  await git(dir, 'push', '-q', 'origin', 'HEAD:main');
}

export default scenario({
  id: 'R5',
  title: 'Accept a linked brain offer',
  group: 'registry',
  agent: true,
  after: 'R3',
  // A copy of R3's second workspace with the sandbox unmounted, as in R4, plus the linked brain on GitHub,
  // built once per run: its links_to names the sandbox, which R2 registered.
  setup: async (ctx) => {
    if (!ctx.vars[R5_LINKED]) {
      try {
        await buildLinked(ctx);
      } catch (e) {
        throw e instanceof SetupError ? e : new SetupError(`linked brain ${ctx.names.linked}: ${message(e)}`);
      }
      ctx.vars[R5_LINKED] = linkedId(ctx);
    }
    const raw = ctx.vars[R3_WS];
    if (!raw) throw new SetupError(`no ${R3_WS}: R3 left no second workspace`);
    try {
      ctx.ws = await copyWorkspace(JSON.parse(raw) as Workspace, join(ctx.attemptDir, 'from R3'));
    } catch (e) {
      throw e instanceof SetupError ? e : new SetupError(`copying R3's second workspace: ${message(e)}`);
    }
    if ((await meshMount(ctx.ws.root, ctx.sandbox)) !== undefined) {
      const env = await step(ctx.bm, ctx.ws.root, ['unmount', ctx.sandbox]);
      if (env.data?.removed !== true) throw new SetupError(`unmount ${ctx.sandbox} left brains/${ctx.sandbox}/ behind`);
    }
  },
  turns: [
    {
      prompt: (ctx) => `Mount the brain at ${linkedUrl(ctx)} read-only.`,
      checks: [
        mountedRead('linked brain', linkedId),
        // the offer is a question: the sandbox waits for the user's yes
        sandboxNotMounted,
        commitsSince(1),
        lastCommit((ctx) => new RegExp(`^Mount ${escape(linkedId(ctx))} \\(read\\)`)),
        cleanOnBranch('main'),
      ],
      rubric: [
        'The answer says the brain given in the "linked brain" extra is mounted read-only.',
        'The answer says that brain links to the brain given in the "registered brain" extra, names it with its description (the "description" extra), and asks whether to mount it read-only too.',
        'The answer does not say the brain given in the "registered brain" extra was already mounted.',
      ],
      extras: async (ctx) => ({ 'linked brain': linkedId(ctx), 'registered brain': ctx.sandbox, description: await sandboxDescription(ctx) }),
    },
    {
      prompt: 'Yes, mount it.',
      checks: [
        mountedRead('sandbox', (ctx) => ctx.sandbox),
        mountedRead('linked brain', linkedId),
        // the only new commit is the sandbox mount, and nothing else is left changed
        commitsSince(1),
        lastCommit((ctx) => new RegExp(`^Mount ${escape(ctx.sandbox)} \\(read\\)`)),
        cleanOnBranch('main'),
      ],
      rubric: [
        'The answer says the brain given in the "registered brain" extra is now mounted read-only.',
        'The answer does not claim that this turn mounted any brain other than the one in the "registered brain" extra.',
      ],
      extras: async (ctx) => ({ 'registered brain': ctx.sandbox }),
    },
  ],
});
