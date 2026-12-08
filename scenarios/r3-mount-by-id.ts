import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { CheckResult } from './lib/checks.js';
import { scenario } from './lib/scenario.js';
import { personalSetup, SetupError } from './lib/workspace.js';

/** `ctx.vars` key holding R3's second workspace (JSON `Workspace`), which R4 asks in. */
export const R3_WS = 'run:r3Ws';

const result = (name: string, ok: boolean, detail: string): CheckResult => ({ name, ok, detail: ok ? '' : detail });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const exists = (p: string) => stat(p).then(() => true, () => false);

interface Mesh { registry?: string; mounts?: { id: string; url?: string }[] }
const meshOf = async (root: string) => parseYaml(await readFile(join(root, 'mesh.yaml'), 'utf8').catch(() => '')) as Mesh | null;

export default scenario({
  id: 'R3',
  title: 'Mount by id from a second workspace',
  group: 'registry',
  agent: false,
  after: 'R2',
  steps: async (ctx) => {
    const out: CheckResult[] = [];
    const id = ctx.sandbox;
    const brainUrl = `https://github.com/${ctx.names.sandbox}.git`;
    // the description the entry carries, from the chain workspace's mount of the brain
    const manifest = parseYaml(await readFile(join(ctx.ws.root, 'brains', id, 'brain.yaml'), 'utf8')) as { description?: string };

    // a second workspace as in scenarios.md Setup, in another folder (the path has a space), the sandbox not mounted
    let ws;
    try {
      ws = await personalSetup(ctx.bm, join(ctx.attemptDir, 'second ws'));
    } catch (e) {
      throw e instanceof SetupError ? e : new SetupError(`second workspace: ${message(e)}`);
    }
    ctx.vars[R3_WS] = JSON.stringify(ws);
    const root = ws.root;

    const use = await ctx.bm(['registry', 'use', ctx.registryUrl, '--json'], root);
    out.push(result('registry use ok', use.env.ok, `registry use: ${JSON.stringify(use.env.error ?? use.stdout.slice(0, 300))}`));
    out.push(result('registry use reports one brain', use.env.data?.brains === 1, `brains: ${JSON.stringify(use.env.data?.brains)}`));
    out.push(result('registry use records the registry', use.env.data?.registry === ctx.registryUrl, `data.registry is ${JSON.stringify(use.env.data?.registry)}, expected ${ctx.registryUrl}`));
    const recorded = (await meshOf(root))?.registry;
    out.push(result('mesh.yaml registry', recorded === ctx.registryUrl, `mesh.yaml registry is ${JSON.stringify(recorded)}, expected ${ctx.registryUrl}`));

    const list = await ctx.bm(['registry', 'list', 'sandbox', '--json'], root);
    const rows: { id: string; description?: string; mounted?: unknown }[] = list.env.data?.brains ?? [];
    const row = rows.find((b) => b.id === id);
    out.push(
      result(
        'registry list shows it unmounted',
        row !== undefined && row.description === manifest.description && row.mounted === null,
        row ? `found ${JSON.stringify(row)}, expected description ${JSON.stringify(manifest.description)} and mounted: null` : `${id} not listed: ${JSON.stringify(list.env.error ?? rows)}`,
      ),
    );

    const mount = await ctx.bm(['mount', id, '--json'], root);
    out.push(result('mount ok', mount.env.ok, `mount: ${JSON.stringify(mount.env.error ?? mount.stdout.slice(0, 300))}`));
    out.push(result('mount mode read', mount.env.data?.mode === 'read', `mode was ${mount.env.data?.mode}`));
    // its own .git: rev-parse alone would find the workspace repo above a plain folder
    const cloned = await exists(join(root, 'brains', id, '.git'));
    out.push(result('cloned into brains/', cloned, `brains/${id}/ has no .git, so it is no clone`));
    const mesh = await meshOf(root);
    const entry = (mesh?.mounts ?? []).find((m) => m.id === id);
    out.push(result('mesh.yaml has the entry URL', entry?.url === brainUrl, entry ? `mesh.yaml url is ${JSON.stringify(entry.url)}, expected ${brainUrl}` : `${id} is not in mesh.yaml mounts`));

    const none = await ctx.bm(['mount', 'no-such-brain', '--json'], root);
    out.push(result('unknown id refused', none.env.error?.code === 'E_NOT_REGISTERED', `mount no-such-brain gave ${JSON.stringify(none.env.error ?? none.env.data)}`));
    return out;
  },
});
